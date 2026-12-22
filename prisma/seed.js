"use strict";
/**
 * Seed script for Twiggy Genie
 * Loads original dataset preserving all IDs (R001-R120, D0001-D3000)
 * Run with: npm run db:seed
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const client_1 = require("@prisma/client");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const prisma = new client_1.PrismaClient();
// Canonical allergen mapping from dataset strings
const ALLERGEN_LIST = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];
// Veg type mapping from dataset strings
const VEG_TYPE_MAP = {
    'veg': 'VEG',
    'nonveg': 'NONVEG',
    'egg': 'NONVEG', // Egg dishes treated as non-veg for diet restrictions
};
async function main() {
    console.log('🌱 Starting database seed...');
    // Clear existing data (in correct order for FK constraints)
    console.log('  Clearing existing data...');
    await prisma.cartItem.deleteMany();
    await prisma.confirmation.deleteMany();
    await prisma.order.deleteMany();
    await prisma.cart.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.restaurant.deleteMany();
    // Note: Don't delete users/profiles in case there are test users
    // Load restaurants
    console.log('  Loading restaurants...');
    const restaurantsPath = path.join(__dirname, '..', 'data', 'twiggy_genie_v1', 'restaurants.json');
    const restaurantsData = JSON.parse(fs.readFileSync(restaurantsPath, 'utf-8'));
    for (const r of restaurantsData) {
        await prisma.restaurant.create({
            data: {
                id: r.id,
                name: r.name,
                city: r.city,
                cuisine: r.cuisine,
                description: r.description, // Stored as opaque display string
                lat: r.lat,
                lng: r.lng,
                rating: r.rating,
                openHours: r.open_hours,
                isOpen: r.is_open,
                priceBand: r.price_band,
            },
        });
    }
    console.log(`  ✅ Created ${restaurantsData.length} restaurants`);
    // Load dishes
    console.log('  Loading dishes...');
    const dishesPath = path.join(__dirname, '..', 'data', 'twiggy_genie_v1', 'dishes.json');
    const dishesData = JSON.parse(fs.readFileSync(dishesPath, 'utf-8'));
    let createdDishes = 0;
    for (const d of dishesData) {
        // Map allergens to JSON array string
        const allergens = d.allergens
            .filter(a => ALLERGEN_LIST.includes(a))
            .map(a => a.toUpperCase());
        const allergensJson = JSON.stringify(allergens);
        // Map veg_type - validate it's a known value
        const vegType = VEG_TYPE_MAP[d.veg_type];
        if (!vegType) {
            console.warn(`  ⚠️ Unknown veg_type "${d.veg_type}" for dish ${d.id}, defaulting to VEG`);
        }
        await prisma.dish.create({
            data: {
                id: d.id,
                restaurantId: d.restaurant_id,
                name: d.name,
                vegType: vegType || 'VEG',
                jainFriendly: d.jain_friendly,
                spiceLevel: d.spice_level,
                allergens: allergensJson,
                price: d.price,
                prepMinutes: d.prep_minutes,
                rating: d.rating,
            },
        });
        createdDishes++;
    }
    console.log(`  ✅ Created ${createdDishes} dishes`);
    // Verify counts
    const restaurantCount = await prisma.restaurant.count();
    const dishCount = await prisma.dish.count();
    const openRestaurants = await prisma.restaurant.count({ where: { isOpen: true } });
    const closedRestaurants = await prisma.restaurant.count({ where: { isOpen: false } });
    console.log('\n📊 Seed verification:');
    console.log(`  Restaurants: ${restaurantCount} (open: ${openRestaurants}, closed: ${closedRestaurants})`);
    console.log(`  Dishes: ${dishCount}`);
    // Verify ID ranges
    const restaurants = await prisma.restaurant.findMany({ select: { id: true }, orderBy: { id: 'asc' } });
    const firstRestId = restaurants[0]?.id;
    const lastRestId = restaurants[restaurants.length - 1]?.id;
    console.log(`  Restaurant ID range: ${firstRestId} - ${lastRestId}`);
    const dishes = await prisma.dish.findMany({ select: { id: true }, orderBy: { id: 'asc' }, take: 2 });
    const firstDishId = dishes[0]?.id;
    const lastDish = await prisma.dish.findFirst({ select: { id: true }, orderBy: { id: 'desc' } });
    console.log(`  Dish ID range: ${firstDishId} - ${lastDish?.id}`);
    // Verify FK integrity
    const orphanDishes = await prisma.$queryRaw `
    SELECT COUNT(*) as count FROM dishes d
    LEFT JOIN restaurants r ON d.restaurant_id = r.id
    WHERE r.id IS NULL
  `;
    console.log(`  Orphan dishes (FK check): ${orphanDishes[0]?.count || 0}`);
    console.log('\n✅ Seed completed successfully!');
}
main()
    .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
})
    .finally(async () => {
    await prisma.$disconnect();
});
//# sourceMappingURL=seed.js.map