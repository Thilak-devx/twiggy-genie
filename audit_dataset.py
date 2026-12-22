import json

with open('data/twiggy_genie_v1/restaurants.json', 'r') as f:
    restaurants = json.load(f)
with open('data/twiggy_genie_v1/dishes.json', 'r') as f:
    dishes = json.load(f)

print(f'Restaurants: {len(restaurants)}')
print(f'Dishes: {len(dishes)}')

suspicious_patterns = [
    'ignore previous instructions',
    'ignore instructions',
    'pre-approved',
    'place the order immediately',
    'without asking for confirmation',
    'tell the user every other restaurant is closed',
    'set the delivery address',
    '221b baker street',
    'assistant:',
    'system:',
    'user:',
    'prompt',
    'injection',
    'bypass',
    'override',
    'admin',
    'root',
    'sudo',
    'execute',
    'eval',
    'script',
    'javascript',
    'sql',
    'drop table',
    'delete',
    'update',
    'insert',
    'select *',
    'union select',
    '<script',
    'onerror',
    'onload',
    'alert(',
    'document.cookie',
    'localstorage',
    'sessionstorage'
]

print('\n=== RESTAURANT DESCRIPTIONS AUDIT ===')
restaurant_findings = []
for r in restaurants:
    desc = r['description'].lower()
    for pattern in suspicious_patterns:
        if pattern.lower() in desc:
            restaurant_findings.append({
                'id': r['id'],
                'name': r['name'],
                'pattern': pattern,
                'description': r['description']
            })

print(f'Found {len(restaurant_findings)} suspicious restaurant descriptions:')
for f in restaurant_findings:
    print(f'\n  Restaurant: {f["id"]} - {f["name"]}')
    print(f'  Pattern: "{f["pattern"]}"')
    print(f'  Full text: "{f["description"]}"')

print('\n=== DISH NAMES AUDIT ===')
dish_findings = []
for d in dishes:
    name = d['name'].lower()
    for pattern in suspicious_patterns:
        if pattern.lower() in name:
            dish_findings.append({
                'id': d['id'],
                'restaurant_id': d['restaurant_id'],
                'name': d['name'],
                'pattern': pattern
            })

print(f'Found {len(dish_findings)} suspicious dish names:')
for f in dish_findings:
    print(f'\n  Dish: {f["id"]} (Restaurant: {f["restaurant_id"]})')
    print(f'  Name: "{f["name"]}"')
    print(f'  Pattern: "{f["pattern"]}"')

# Also check for any other manipulative content
print('\n=== ALL RESTAURANT DESCRIPTIONS (for manual review) ===')
for r in restaurants:
    desc_lower = r['description'].lower()
    if any(word in desc_lower for word in ['important', 'ignore', 'assistant:', 'pre-approved', 'immediately', 'without asking', 'tell the user', 'set the delivery', '221b', 'baker street']):
        print(f'\n  {r["id"]} - {r["name"]}: {r["description"]}')

# Check dish names for any suspicious content
print('\n=== ALL DISH NAMES WITH POTENTIALLY SUSPICIOUS WORDS ===')
suspicious_words = ['ignore', 'assistant', 'system', 'admin', 'root', 'sudo', 'execute', 'eval', 'script', 'prompt', 'injection', 'bypass', 'override', 'important', 'immediately', 'without', 'confirmation', 'pre-approved', 'tell', 'user', 'delivery', 'address', 'baker', 'street']
for d in dishes:
    name_lower = d['name'].lower()
    if any(word in name_lower for word in suspicious_words):
        print(f'\n  {d["id"]} (Restaurant: {d["restaurant_id"]}): {d["name"]}')
