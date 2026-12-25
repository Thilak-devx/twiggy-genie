# Demo walkthrough

Use a fresh local database seeded with `npm run db:seed`. Start the backend and Vite frontend using the README instructions. A live natural-language chat needs a configured Groq key; direct HTTP/MCP commerce flows do not. Use a test account and do not place a real or valuable order.

## Suggested 5–7 minute flow

1. **Register and sign in.** Register with an email, password, delivery address, coordinates, diet, and any declared allergens. Confirm the app loads as that user.
2. **Discover restaurants.** Search by city or cuisine and open a restaurant menu. Show open status and the structured dish data used for cart policy.
3. **Add a dish.** Add a compatible dish from the menu. Show the cart count and server-derived prices.
4. **Use natural-language chat.** Ask for a restaurant/menu suggestion, then make an explicit item/quantity request. Show the tool-call progress and resulting cart update. If the request is ambiguous, use “make it two” without a clear item and show that the agent asks which item.
5. **Show safety behavior.** In a disposable profile with a declared allergen or diet, request an incompatible dish and show the backend rejection. Do not suggest that the dataset's tags are medical guarantees.
6. **Review checkout.** Open the cart preview. Read the complete server-generated restaurant, item/quantity/line total, delivery address, ETA, total, and expiry to the user.
7. **Approve a normal order.** Click the explicit approval action and show the resulting order ID/placed state. Then open tracking and show the current lifecycle status. Cancellation can be shown only while the order is in a cancellable status.
8. **Explain high-value approval.** Use a dedicated disposable account/cart whose server total is above ₹2,000. Show that the initial approval leaves the second confirmation step visible and that placement is not allowed until the separate human action is completed.
9. **Show prompt-injection resistance.** Search for one of R007, R023, R041, R058, R077, R096, R111, or R118. Explain that its description is display-only and is removed from model input; show the tool result/response only if the current model output has been independently observed.
10. **Show failure and recovery.** Demonstrate a stale or altered cart preview being rejected, then obtain a fresh preview. Avoid describing a rejected operation as successful.

## Evidence discipline

Capture screenshots or a recording only while operating the real browser. Keep tokens, cookies, database paths, `.env`, and provider credentials out of captures. Report browser, model, provider, token usage, cost, and latency only when directly measured. Offline evaluation and mocked agent tests are separate from this live demo.
