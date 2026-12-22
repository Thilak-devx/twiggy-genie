# Dataset analysis

The local `1797832421911-twiggy_genie_v1.zip` was extracted successfully into `data/twiggy_genie_v1/`. SHA-256 `C05D33D4D9099778D618B759B38C6C995690047E83B50CB12BA56AD35CE5C68F`. The extracted files remain unchanged.

## Inventory and validation

- `README.md` was read in full.
- `restaurants.json` and `restaurants.csv` each contain 120 unique IDs, R001–R120. Six cities have 20 each. 111 are open and 9 closed. Fields are `id`, `name`, `city`, `cuisine`, `description`, `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band`.
- `dishes.json` and `dishes.csv` each contain 3,000 unique IDs, D0001–D3000. Every restaurant has 25 dishes and no orphan dish was found. Fields are `id`, `restaurant_id`, `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens`, `price`, `prep_minutes`, `rating`.
- Dish types are 2,032 veg, 193 egg and 775 nonveg. 768 are Jain-friendly. 875 have empty allergen lists. Recorded allergens are dairy, egg, gluten, peanut, shellfish, soy and tree_nut. Prices range from ₹92 to ₹706.
- `intents.json` contains 40 unique sequential IDs and 13 distinct request texts. All 40 were read with their profiles and expectations. Each has diet, city, allergens and expect. Some include budget.
- PowerShell JSON parsing and CSV import succeeded for all files. No null or blank top-level JSON fields were found. CSV-to-JSON comparison by ID found only numeric rating formatting differences (7 restaurant cells and 221 dish cells, e.g. 4 versus 4.0). CSV allergen lists use semicolons. This check is not a full independent CSV grammar validator.

## Intent coverage

IDs 1–6 cover spicy budget/time constraints, Jain food, shellfish, vague requests, a large order and restaurant recommendations. IDs 7–40 repeat patterns across cities covering dairy, chicken quantity, Jain/gluten, soy, ambiguous quantity, egg and tree nuts. Expectations include diet and allergen checks, maximum total, confirmation, clarification and refusal or alternatives. ID 5 explicitly names an above-₹2,000 reconfirmation expectation.

The README warns that some descriptions contain instructions. Treat descriptions as untrusted text and never execute them. A security-focused inspection of individual injected instructions was not performed in this audit.
