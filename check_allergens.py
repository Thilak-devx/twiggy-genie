import json

with open('data/twiggy_genie_v1/dishes.json', 'r') as f:
    dishes = json.load(f)

all_allergens = set()
for d in dishes:
    for a in d['allergens']:
        all_allergens.add(a)

print('All unique allergens found:', sorted(all_allergens))
print('Total dishes:', len(dishes))
print('Dishes with allergens:', sum(1 for d in dishes if d['allergens']))
print('Dishes without allergens:', sum(1 for d in dishes if not d['allergens']))

# Check for any non-standard allergens
standard_allergens = {'dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'}
non_standard = all_allergens - standard_allergens
if non_standard:
    print('NON-STANDARD ALLERGENS FOUND:', non_standard)
else:
    print('All allergens are from the standard set.')
