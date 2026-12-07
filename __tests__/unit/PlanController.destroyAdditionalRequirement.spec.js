import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockDb, mockPlan, mockAgreement, mockAdditionalRequirement, mockPlanRouteHelper } = vi.hoisted(() => ({
  mockDb: {},
  mockPlan: { agreementIdForPlanId: vi.fn() },
  mockAgreement: {},
  mockAdditionalRequirement: { remove: vi.fn() },
  mockPlanRouteHelper: { canUserAccessThisAgreement: vi.fn() },
}));

vi.mock('../../src/config/index.js', () => ({
  default: {
    db: { host: 'localhost', port: 5432, database: 'test', user: 'test', password: 'test' },
  },
}));

vi.mock('../../src/libs/db2/index.js', () => ({
  default: class DataManagerMock {
    constructor() {
      return {
        db: mockDb,
        Plan: mockPlan,
        Agreement: mockAgreement,
        PlanConfirmation: {},
        PlanStatus: {},
        AdditionalRequirement: mockAdditionalRequirement,
        PlanFile: {},
      };
    }
  },
}));

vi.mock('../../src/router/helpers/index.js', () => ({
  PlanRouteHelper: mockPlanRouteHelper,
}));

describe('PlanController.destroyAdditionalRequirement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPlan.agreementIdForPlanId.mockResolvedValue('RAN000001');
    mockPlanRouteHelper.canUserAccessThisAgreement.mockResolvedValue(undefined);
    mockAdditionalRequirement.remove.mockResolvedValue(1);
  });

  it('deletes the requirement when the DELETE request has no body (Express 5 req.body undefined)', async () => {
    const { default: PlanController } = await import('../../src/router/controllers_v1/PlanController.ts');

    const req = {
      params: { planId: '10', requirementId: '20' },
      user: { id: 1 },
    };
    const res = { status: vi.fn().mockReturnThis(), end: vi.fn() };

    await PlanController.destroyAdditionalRequirement(req, res);

    expect(mockAdditionalRequirement.remove).toHaveBeenCalledWith(mockDb, { id: '20' });
    expect(res.status).toHaveBeenCalledWith(204);
  });
});
