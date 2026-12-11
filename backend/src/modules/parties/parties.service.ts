import { ConflictException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Customer } from '../customers/entities/customer.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { CustomerStatus } from '../../shared/enums/customer-status.enum';
import { Party } from './entities/party.entity';

type PartyProfile = Pick<
  Party,
  | 'name'
  | 'business_name'
  | 'contact_person'
  | 'mobile'
  | 'email'
  | 'gstin'
  | 'address'
  | 'city'
  | 'state'
  | 'state_code'
  | 'pincode'
>;

@Injectable()
export class PartiesService {
  async upsertFromCustomer(
    manager: EntityManager,
    customer: Customer,
    preserveExisting = false,
  ): Promise<Party> {
    return this.upsert(manager, {
      currentPartyId: customer.party_id ?? undefined,
      preserveExisting,
      profile: {
        name: customer.name,
        business_name: customer.business_name ?? null,
        contact_person: customer.contact_person ?? null,
        mobile: customer.mobile,
        email: customer.email ?? null,
        gstin: customer.gstin?.trim().toUpperCase() || null,
        address: customer.billing_address,
        city: customer.city,
        state: customer.state,
        state_code: customer.state_code,
        pincode: customer.pincode ?? null,
      },
    });
  }

  async upsertFromVendor(
    manager: EntityManager,
    vendor: Vendor,
    preserveExisting = false,
    businessName?: string,
  ): Promise<Party> {
    const partyRepository = manager.getRepository(Party);
    const gstin = vendor.gstin?.trim().toUpperCase();
    const currentParty = vendor.party_id
      ? await partyRepository.findOne({ where: { id: vendor.party_id } })
      : gstin
        ? await partyRepository.findOne({ where: { gstin } })
        : undefined;
    const hasCustomerRole = currentParty
      ? Boolean(
          await manager.getRepository(Customer).findOne({
            where: { party_id: currentParty.id },
            select: ['id'],
          }),
        )
      : false;

    return this.upsert(manager, {
      currentPartyId: vendor.party_id ?? undefined,
      preserveExisting,
      profile: {
        name: currentParty && hasCustomerRole ? currentParty.name : vendor.name,
        business_name: hasCustomerRole
          ? vendor.name
          : businessName?.trim() || null,
        contact_person: vendor.contact_person ?? null,
        mobile: vendor.mobile,
        email: vendor.email ?? null,
        gstin: vendor.gstin?.trim().toUpperCase() || null,
        address: vendor.address,
        city: vendor.city,
        state: vendor.state,
        state_code: vendor.state_code,
        pincode: vendor.pincode ?? null,
      },
    });
  }

  async getOrCreateForVendorRole(
    manager: EntityManager,
    party: Party,
  ): Promise<Vendor | null> {
    const vendorRepository = manager.getRepository(Vendor);
    const existingVendor = await vendorRepository.findOne({
      where: { party_id: party.id },
    });

    if (existingVendor) {
      return null;
    }

    const duplicateMobile = await vendorRepository.findOne({
      where: { mobile: party.mobile },
    });
    if (duplicateMobile) {
      throw new ConflictException(
        'A vendor with this mobile number already exists.',
      );
    }

    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      'accounts_software_vendor_code_sequence',
    ]);
    const latestVendor = await vendorRepository
      .createQueryBuilder('vendor')
      .where("vendor.vendor_code LIKE 'VEN-%'")
      .orderBy('vendor.vendor_code', 'DESC')
      .getOne();
    const latestNumber = latestVendor
      ? Number(latestVendor.vendor_code.replace('VEN-', ''))
      : 0;
    if (!Number.isSafeInteger(latestNumber) || latestNumber < 0) {
      throw new ConflictException('Unable to generate vendor code.');
    }

    const vendor = vendorRepository.create({
      party_id: party.id,
      vendor_code: `VEN-${String(latestNumber + 1).padStart(5, '0')}`,
      name: party.business_name || party.name,
      contact_person: party.contact_person,
      mobile: party.mobile,
      email: party.email,
      gstin: party.gstin,
      address: party.address,
      city: party.city,
      state: party.state,
      state_code: party.state_code,
      pincode: party.pincode,
      bank_name: null,
      bank_account_number: null,
      bank_ifsc: null,
      bank_verification_status: 'NOT_SUBMITTED',
      bank_verified_by_id: null,
      bank_verified_at: null,
      bank_verification_notes: null,
      opening_balance: 0,
      status: CustomerStatus.ACTIVE,
    });

    return vendorRepository.save(vendor);
  }

  async getOrCreateForCustomerRole(
    manager: EntityManager,
    party: Party,
  ): Promise<Customer | null> {
    const customerRepository = manager.getRepository(Customer);
    const existingCustomer = await customerRepository.findOne({
      where: { party_id: party.id },
    });

    if (existingCustomer) {
      return null;
    }

    const duplicateMobile = await customerRepository.findOne({
      where: { mobile: party.mobile },
    });
    if (duplicateMobile) {
      throw new ConflictException(
        'A customer with this mobile number already exists.',
      );
    }

    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      'accounts_software_customer_code_sequence',
    ]);
    const customerCount = await customerRepository.count();

    const customer = customerRepository.create({
      party_id: party.id,
      customer_code: `CUST-${String(customerCount + 1).padStart(4, '0')}`,
      name: party.name,
      business_name: party.business_name,
      contact_person: party.contact_person,
      mobile: party.mobile,
      email: party.email,
      gstin: party.gstin,
      billing_address: party.address,
      city: party.city,
      state: party.state,
      state_code: party.state_code,
      pincode: party.pincode,
      opening_balance: 0,
      status: CustomerStatus.ACTIVE,
    });

    return customerRepository.save(customer);
  }

  private async upsert(
    manager: EntityManager,
    input: {
      currentPartyId?: string;
      preserveExisting?: boolean;
      profile: PartyProfile;
    },
  ): Promise<Party> {
    const partyRepository = manager.getRepository(Party);
    const gstin = input.profile.gstin?.trim().toUpperCase() || null;

    if (gstin) {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `accounts_software_party_gstin:${gstin}`,
      ]);
    }

    let party = input.currentPartyId
      ? await partyRepository.findOne({
          where: { id: input.currentPartyId },
        })
      : null;

    const partyByGstin = gstin
      ? await partyRepository.findOne({ where: { gstin } })
      : null;

    if (
      input.currentPartyId &&
      partyByGstin &&
      partyByGstin.id !== input.currentPartyId
    ) {
      throw new ConflictException(
        'This GSTIN is already registered.',
      );
    }

    if (!input.currentPartyId && input.preserveExisting && partyByGstin) {
      throw new ConflictException(
        'This GSTIN is already registered.',
      );
    }

    if (!party && partyByGstin) {
      party = partyByGstin;
    }

    if (!party) {
      party = partyRepository.create(input.profile);
    } else {
      Object.assign(party, input.profile);
    }

    party.gstin = gstin;
    const savedParty = await partyRepository.save(party);
    await this.syncRoleDetails(manager, savedParty);
    return savedParty;
  }

  private async syncRoleDetails(
    manager: EntityManager,
    party: Party,
  ): Promise<void> {
    await manager.getRepository(Customer).update(
      { party_id: party.id },
      {
        name: party.name,
        business_name: party.business_name,
        contact_person: party.contact_person,
        mobile: party.mobile,
        email: party.email,
        gstin: party.gstin,
        billing_address: party.address,
        city: party.city,
        state: party.state,
        state_code: party.state_code,
        pincode: party.pincode,
      },
    );

    await manager.getRepository(Vendor).update(
      { party_id: party.id },
      {
        name: party.business_name || party.name,
        contact_person: party.contact_person,
        mobile: party.mobile,
        email: party.email,
        gstin: party.gstin,
        address: party.address,
        city: party.city,
        state: party.state,
        state_code: party.state_code,
        pincode: party.pincode,
      },
    );
  }
}
