import { describe, it, expect } from 'vitest';
import { ClosingApprovalService } from './closing-approval.service';

describe('ClosingApprovalService (2-level approval flow)', () => {
  it('starts pending, advances analyst -> manager, and resets cleanly', () => {
    const svc = new ClosingApprovalService();
    const month = `2026-12-${Date.now()}`;

    const initial = svc.get('agua', month);
    expect(initial.stage).toBe('pending');
    expect(initial.analystReviewedBy).toBeNull();
    expect(initial.managerApprovedBy).toBeNull();

    const step1 = svc.markAnalystReviewed('agua', month, 'analista@shopping.com');
    expect(step1.stage).toBe('analyst_reviewed');
    expect(step1.analystReviewedBy).toBe('analista@shopping.com');
    expect(step1.managerApprovedBy).toBeNull();
    expect(Object.isFrozen(step1)).toBe(true);

    const step2 = svc.markManagerApproved('agua', month, 'gerencia@shopping.com');
    expect(step2.stage).toBe('manager_approved');
    expect(step2.analystReviewedBy).toBe('analista@shopping.com');
    expect(step2.managerApprovedBy).toBe('gerencia@shopping.com');
    expect(Object.isFrozen(step2)).toBe(true);

    const reset = svc.reset('agua', month);
    expect(reset.stage).toBe('pending');
    expect(svc.get('agua', month).stage).toBe('pending');
  });

  it('keeps approvals isolated per utility type and month', () => {
    const svc = new ClosingApprovalService();
    const month = `2026-11-${Date.now()}`;

    svc.markAnalystReviewed('luz', month, 'a@shopping.com');
    expect(svc.get('luz', month).stage).toBe('analyst_reviewed');
    expect(svc.get('agua', month).stage).toBe('pending');
    expect(svc.get('gas', month).stage).toBe('pending');
  });
});
