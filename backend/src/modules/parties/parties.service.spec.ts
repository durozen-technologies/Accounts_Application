import { describe, expect, it, vi } from 'vitest';
import { Customer } from '../customers/entities/customer.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { Party } from './entities/party.entity';
import { PartiesService } from './parties.service';

describe('PartiesService', () => {
  it('allows the current party to retain its GSTIN while synchronizing its roles', async () => {
    const partyRepository = {
      findOne: vi.fn().mockResolvedValue({
        id: 'party-1',
        name: 'Old name',
        business_name: null,
      }),
      save: vi.fn(async (party: Record<string, unknown>) => ({
        ...party,
        id: 'party-1',
      })),
    };
    const customerRepository = { update: vi.fn() };
    const vendorRepository = { update: vi.fn() };
    const manager = {
      query: vi.fn().mockResolvedValue([]),
      getRepository: vi.fn((entity: unknown) => {
        if (entity === Party) return partyRepository;
        if (entity === Customer) return customerRepository;
        if (entity === Vendor) return vendorRepository;
        throw new Error('Unexpected repository request');
      }),
    };
    const service = new PartiesService();

    const party = await service.upsertFromCustomer(
      manager as never,
      {
        party_id: 'party-1',
        name: 'Durozen Services',
        business_name: 'Durozen Technologies',
        contact_person: 'Accounts',
        mobile: '9876543210',
        email: null,
        gstin: ' 33ABCDE1234F1Z5 ',
        billing_address: '1 Main Road',
        city: 'Chennai',
        state: 'Tamil Nadu',
        state_code: '33',
        pincode: null,
      } as Customer,
    );

    expect(manager.query).toHaveBeenCalledWith(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['accounts_software_party_gstin:33ABCDE1234F1Z5'],
    );
    expect(party.id).toBe('party-1');
    expect(partyRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'party-1',
        name: 'Durozen Services',
        gstin: '33ABCDE1234F1Z5',
      }),
    );
    expect(vendorRepository.update).toHaveBeenCalledWith(
      { party_id: 'party-1' },
      expect.objectContaining({
        name: 'Durozen Technologies',
        gstin: '33ABCDE1234F1Z5',
      }),
    );
  });

  it('rejects a GSTIN already assigned to another party', async () => {
    const existingParty = {
      id: 'party-1',
      name: 'Existing legal name',
      gstin: '33ABCDE1234F1Z5',
    };
    const partyRepository = {
      findOne: vi.fn().mockResolvedValue(existingParty),
      save: vi.fn(),
    };
    const customerRepository = { update: vi.fn() };
    const vendorRepository = { update: vi.fn() };
    const manager = {
      query: vi.fn().mockResolvedValue([]),
      getRepository: vi.fn((entity: unknown) => {
        if (entity === Party) return partyRepository;
        if (entity === Customer) return customerRepository;
        if (entity === Vendor) return vendorRepository;
        throw new Error('Unexpected repository request');
      }),
    };

    await expect(
      new PartiesService().upsertFromCustomer(
        manager as never,
        {
        name: 'Submitted name',
        business_name: null,
        contact_person: null,
        mobile: '9876543210',
        email: null,
        gstin: '33ABCDE1234F1Z5',
        billing_address: 'Submitted address',
        city: 'Chennai',
        state: 'Tamil Nadu',
        state_code: '33',
        pincode: null,
        } as Customer,
        true,
      ),
    ).rejects.toThrow('This GSTIN is already registered.');

    expect(partyRepository.save).not.toHaveBeenCalled();
    expect(customerRepository.update).not.toHaveBeenCalled();
    expect(vendorRepository.update).not.toHaveBeenCalled();
  });

  it('creates a vendor role with its own code and zero opening balance', async () => {
    const vendor = {
      id: 'vendor-1',
      vendor_code: 'VEN-00001',
      opening_balance: 0,
    };
    const vendorRepository = {
      findOne: vi.fn().mockResolvedValue(null),
      createQueryBuilder: vi.fn(() => ({
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        getOne: vi.fn().mockResolvedValue(null),
      })),
      create: vi.fn((value: Record<string, unknown>) => value),
      save: vi.fn().mockResolvedValue(vendor),
    };
    const manager = {
      query: vi.fn().mockResolvedValue([]),
      getRepository: vi.fn((entity: unknown) => {
        if (entity === Vendor) return vendorRepository;
        throw new Error('Unexpected repository request');
      }),
    };
    const party = {
      id: 'party-1',
      name: 'Legal name',
      business_name: 'Business name',
      mobile: '9876543210',
      address: '1 Main Road',
      city: 'Chennai',
      state: 'Tamil Nadu',
      state_code: '33',
    } as Party;

    const created = await new PartiesService().getOrCreateForVendorRole(
      manager as never,
      party,
    );

    expect(created).toBe(vendor);
    expect(vendorRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        party_id: 'party-1',
        vendor_code: 'VEN-00001',
        name: 'Business name',
        opening_balance: 0,
      }),
    );
  });

  it('creates a customer role for a vendor party with a separate code', async () => {
    const customer = {
      id: 'customer-1',
      customer_code: 'CUST-0001',
      opening_balance: 0,
    };
    const customerRepository = {
      findOne: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn((value: Record<string, unknown>) => value),
      save: vi.fn().mockResolvedValue(customer),
    };
    const manager = {
      query: vi.fn().mockResolvedValue([]),
      getRepository: vi.fn((entity: unknown) => {
        if (entity === Customer) return customerRepository;
        throw new Error('Unexpected repository request');
      }),
    };
    const party = {
      id: 'party-1',
      name: 'Legal name',
      business_name: 'Business name',
      mobile: '9876543210',
      address: '1 Main Road',
      city: 'Chennai',
      state: 'Tamil Nadu',
      state_code: '33',
    } as Party;

    const created = await new PartiesService().getOrCreateForCustomerRole(
      manager as never,
      party,
    );

    expect(created).toBe(customer);
    expect(manager.query).toHaveBeenCalledWith(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['accounts_software_customer_code_sequence'],
    );
    expect(customerRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        party_id: 'party-1',
        customer_code: 'CUST-0001',
        name: 'Legal name',
        opening_balance: 0,
      }),
    );
  });
});
