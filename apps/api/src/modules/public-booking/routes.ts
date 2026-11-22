import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';

import { hospitalSlugSchema } from '@mediagent/shared';

import type { RateLimiter } from '@/lib/rate-limiter';
import { rateLimit } from '@/middleware/rate-limit';
import { createAvailabilityHandler } from '@/modules/availability/routes';
import type { AvailabilityService } from '@/modules/availability/service';

import type { PublicBookingService } from './service';

export interface PublicBookingRouterDeps {
  service: PublicBookingService;
  availability: AvailabilityService;
  rateLimiter: RateLimiter;
}

const doctorIdQuery = z.object({ doctorId: z.uuid().optional() });

/**
 * Mounted at /public/hospitals/:slug — no auth, so patients can browse before signing in.
 *   GET /directory                                   active departments + listed doctors
 *   GET /availability?doctorId|departmentId&from&to  free slots (same rules as the tenant route)
 * Booking itself still requires a patient session (phone OTP).
 */
export function createPublicBookingRouter(deps: PublicBookingRouterDeps): Router {
  const { service } = deps;
  const hospitalId = (req: Request) =>
    service.resolveHospitalId(hospitalSlugSchema.parse(req.params.slug));

  const directory: RequestHandler = async (req, res) => {
    res.json(await service.directory(await hospitalId(req)));
  };

  const availability = createAvailabilityHandler(deps.availability, async (req) => {
    const id = await hospitalId(req);
    const { doctorId } = doctorIdQuery.parse(req.query);
    if (doctorId) await service.assertListedDoctor(id, doctorId);
    return id;
  });

  const router = Router({ mergeParams: true });
  router.use(
    rateLimit(deps.rateLimiter, { name: 'public-booking', limit: 300, windowSeconds: 5 * 60 }),
  );
  router.get('/directory', directory);
  router.get('/availability', availability);
  return router;
}
