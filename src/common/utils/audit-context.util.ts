import { AuditContext } from '../interfaces/audit-context.interface';
import { AppRequest } from '../interfaces/app-request.interface';

export function getAuditContext(req: AppRequest): AuditContext {
  return {
    ipAddress: req.ip,
    userAgent: req.header('user-agent'),
    requestId: req.requestId,
  };
}
