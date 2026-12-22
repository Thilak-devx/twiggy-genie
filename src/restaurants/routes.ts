/**
 * Restaurant Routes
 * GET /restaurants - Search restaurants
 * GET /restaurants/:restaurantId/menu - Get menu
 */

import { FastifyInstance } from 'fastify';
import { searchRestaurants, getMenu } from './service';
import { RestaurantSearchSchema } from '../common/validation';
import { validate } from '../common/validation';
import { Errors } from '../common/errors';

export async function restaurantRoutes(app: FastifyInstance) {
  // Search restaurants (public - no auth required for browsing)
  app.get('/restaurants', async (request, reply) => {
    const input = validate(RestaurantSearchSchema, request.query);
    const result = await searchRestaurants(input);
    return reply.send(result);
  });

  // Get menu (public - no auth required for browsing)
  app.get('/restaurants/:restaurantId/menu', async (request, reply) => {
    const { restaurantId } = request.params as { restaurantId: string };
    const result = await getMenu(restaurantId);
    return reply.send(result);
  });
}