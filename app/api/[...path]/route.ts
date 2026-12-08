import { apiError } from '@/lib/api/response';

/**
 * Unknown API addresses answer in the API's JSON error format instead of the HTML 404 page,
 * so clients can read `error.code`. Existing routes are more specific and always win.
 */
function notFound() {
  return apiError('NOT_FOUND', 'Unknown API endpoint');
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
