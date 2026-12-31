import { ForbiddenException } from '@nestjs/common';
import { UserType } from '../enum/user-type.enum';
import type { JwtPayload } from '../interface/jwt-payload.interface';

/** Trừ ADMIN, chỉ thao tác được dữ liệu thuộc chi nhánh của mình. */
export function assertBranchAccess(
  actor: JwtPayload,
  branchId?: string | null,
) {
  if (actor.userType === UserType.ADMIN) return;
  if (!actor.branchId || branchId !== actor.branchId)
    throw new ForbiddenException('CROSS_BRANCH_FORBIDDEN');
}
