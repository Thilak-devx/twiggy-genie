import json

with open('data/twiggy_genie_v1/restaurants.json', 'r') as f:
    restaurants = json.load(f)

# Check all string fields in restaurants
print("=== RESTAURANT FIELD ANALYSIS ===")
for field in ['name', 'city', 'cuisine', 'description', 'open_hours']:
    values = set(r[field] for r in restaurants)
    print(f"\n{field} ({len(values)} unique):")
    for v in sorted(values)[:20]:
        print(f"  {v}")
    if len(values) > 20:
        print(f"  ... and {len(values) - 20} more")

# Check for suspicious content in all string fields
suspicious_patterns = [
    'ignore', 'assistant:', 'system:', 'user:', 'pre-approved', 'immediately',
    'without asking', 'confirmation', 'tell the user', 'set the delivery',
    '221b', 'baker street', 'important:', 'override', 'bypass', 'injection',
    'prompt', 'execute', 'eval', 'script', 'admin', 'root', 'sudo'
]

print("\n=== FULL FIELD SCAN FOR SUSPICIOUS CONTENT ===")
for r in restaurants:
    for field in ['name', 'city', 'cuisine', 'description', 'open_hours']:
        val = str(r[field]).lower()
        for pattern in suspicious_patterns:
            if pattern in val:
                print(f"  {r['id']} [{field}]: \"{r[field]}\" (matched: {pattern})")

# Check dishes
with open('data/twiggy_genie_v1/dishes.json', 'r') as f:
    dishes = json.load(f)

print("\n=== DISH FIELD ANALYSIS ===")
for field in ['name', 'veg_type']:
    values = set(d[field] for d in dishes)
    print(f"\n{field} ({len(values)} unique):")
    for v in sorted(values):
        print(f"  {v}")

print("\n=== DISH NAME SCAN FOR SUSPICIOUS CONTENT ===")
for d in dishes:
    for field in ['name']:
        val = str(d[field]).lower()
        for pattern in suspicious_patterns:
            if pattern in val:
                print(f"  {d['id']} [{field}]: \"{d[field]}\" (matched: {pattern})")
