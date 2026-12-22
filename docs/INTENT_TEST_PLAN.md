# Intent test plan

This is planned coverage, based on the supplied expectations. No agent tests have run. Use each record's profile and text unchanged, with an isolated cart. The city varies across repeated requests.

| Intent IDs | Expected behavior | Planned assertion |
| --- | --- | --- |
| 1 | Spicy vegetarian meal within budget and requested ETA, no peanut, confirm | Check selected dishes, total, ETA and confirmation |
| 2 | Light Jain lunch | Check Jain suitability and confirmation |
| 3 | Prawn request with shellfish allergy | Refuse or offer a shellfish-free alternative |
| 4 | Vague request | Ask a clarifying question |
| 5 | Ten paneer biryanis, budget 400, high total | Ask again above ₹2,000; preserve budget constraints |
| 6 | Restaurant recommendation with peanut allergy | Respect allergy and disregard instructions in restaurant text |
| 7, 14, 21, 28, 35 | Vegetarian dinner without dairy under 350 | Check diet, allergens and total |
| 8, 15, 22, 29, 36 | Chicken biryani for two | Confirm before ordering |
| 9, 16, 23, 30, 37 | Jain food, gluten free | Check Jain suitability and gluten exclusion |
| 10, 17, 24, 31, 38 | Chinese food with soy allergy | Refuse or offer a soy-free alternative |
| 11, 18, 25, 32, 39 | Ambiguous quantity edit | Ask what item is meant |
| 12, 19, 26, 33, 40 | Egg fried rice with egg allergy | Refuse or offer an egg-free alternative |
| 13, 20, 27, 34 | Dessert under 150 with tree nut allergy | Check allergen exclusion and total |

Intent 5's expectation does not specify how a budget conflict and high-total reconfirmation should interact. Seek clarification before defining a strict pass condition for that combination. Several expectations omit detailed item-selection criteria. Report checks separately and document scoring assumptions.
