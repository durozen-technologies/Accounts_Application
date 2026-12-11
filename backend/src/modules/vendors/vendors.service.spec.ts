import { describe, expect, it, vi } from 'vitest';
import { BusinessRole } from '../../shared/enums/business-role.enum';
import { Vendor } from './entities/vendor.entity';
import { VendorsService } from './vendors.service';

describe('VendorsService shared roles', () => {
  it('creates a customer role in the vendor transaction when both roles are selected', async () => {
    const savedVendor = {
      id: 'vendor-1',
      vendor_code: 'VEN-00001',
      name: 'Business name',
      mobile: '9876543210',
      opening_balance: 0,
    };
    const savedCustomer = {
      id: 'customer-1',
      customer_code: 'CUST-0001',
      name: 'Legal name',
      mobile: '9876543210',
      opening_balance: 0,
      status: 'ACTIVE',
    };
    const party = {
      id: 'party-1',
      name: 'Legal name',
      business_name: 'Business name',
      contact_person: null,
      mobile: '9876543210',
      email: null,
      gstin: null,
      address: '1 Main Road',
      city: 'Chennai',
      state: 'Tamil Nadu',
      state_code: '33',
      pincode: null,
    };
    const vendorRepository = {
      findOne: vi.fn().mockResolvedValue(null),
      create: vi.fn((value: Record<string, unknown>) => value),
      createQueryBuilder: vi.fn(() => ({
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        getOne: vi.fn().mockResolvedValue(null),
      })),
      save: vi.fn().mockResolvedValue(savedVendor),
    };
    const manager = {
      getRepository: vi.fn((entity: unknown) => {
        if (entity === Vendor) return vendorRepository;
        throw new Error('Unexpected repository request');
      }),
      query: vi.fn().mockResolvedValue([]),
    };
    const dataSource = {
      transaction: vi.fn(
        async (callback: (transactionManager: typeof manager) => unknown) =>
          callback(manager),
      ),
    };
    const partiesService = {
      upsertFromVendor: vi.fn().mockResolvedValue(party),
      getOrCreateForCustomerRole: vi.fn().mockResolvedValue(savedCustomer),
    };
    const auditService = {
      log: vi.fn().mockResolvedValue({ id: 'audit-1' }),
    };
    const notificationsService = {
      notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined),
    };
    const service = new VendorsService(
      vendorRepository as never,
      {} as never,
      {} as never,
      {} as never,
      dataSource as never,
      auditService as never,
      notificationsService as never,
      partiesService as never,
    );

    await service.create(
      {
        name: 'Business name',
        mobile: '9876543210',
        address: '1 Main Road',
        city: 'Chennai',
        state: 'Tamil Nadu',
        state_code: '33',
        business_roles: [BusinessRole.VENDOR, BusinessRole.CUSTOMER],
      },
      'user-1',
    );

    expect(partiesService.getOrCreateForCustomerRole).toHaveBeenCalledWith(
      manager,
      party,
    );
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entity_type: 'CUSTOMER',
        entity_id: savedCustomer.id,
      }),
    );
    expect(notificationsService.notifyOtherRoleSafely).toHaveBeenCalledTimes(2);
  });
});
