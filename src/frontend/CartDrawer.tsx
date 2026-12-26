import React from 'react';
import { useApp } from './store';
import { removeCurrentCartItem, updateCurrentCartItem } from './api';

export function CartDrawer({ onCheckout }: { onCheckout: () => void }) {
  const { cart, setCart } = useApp();
  const [pendingDishId, setPendingDishId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const updateQuantity = async (dishId: string, quantity: number) => {
    setPendingDishId(dishId);
    setError(null);
    try {
      setCart(await updateCurrentCartItem(dishId, quantity));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the cart.');
    } finally {
      setPendingDishId(null);
    }
  };

  const removeItem = async (dishId: string) => {
    setPendingDishId(dishId);
    setError(null);
    try {
      setCart(await removeCurrentCartItem(dishId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove the item.');
    } finally {
      setPendingDishId(null);
    }
  };

  return (
    <section aria-label="Cart" className="flex flex-col h-full">
      <div className="p-4 border-b border-gray-200">
        <h2 className="text-lg font-bold text-gray-900">Cart</h2>
        <p className="text-xs text-gray-500 mt-1">{cart.itemCount} items</p>
        {cart.restaurantName && <p className="mt-1 text-xs text-gray-500">From {cart.restaurantName}</p>}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {cart.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-gray-500">
            <span className="text-2xl">🛒</span>
            <p className="mt-2">Your cart is empty</p>
          </div>
        ) : (
          cart.items.map((item) => (
            <div key={item.dishId} className="flex justify-between items-start gap-2 py-2 border-b border-gray-100">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-gray-900">{item.dishName}</div>
                <div className="text-sm text-gray-600">
                  ₹{item.price.toLocaleString('en-IN')} × {item.quantity} = ₹{item.lineTotal.toLocaleString('en-IN')}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Decrease ${item.dishName} quantity`}
                    disabled={pendingDishId === item.dishId || item.quantity <= 1}
                    onClick={() => updateQuantity(item.dishId, item.quantity - 1)}
                    className="h-8 w-8 rounded border border-gray-300 text-gray-700 disabled:opacity-50"
                  >−</button>
                  <span aria-label={`${item.dishName} quantity`}>{item.quantity}</span>
                  <button
                    type="button"
                    aria-label={`Increase ${item.dishName} quantity`}
                    disabled={pendingDishId === item.dishId}
                    onClick={() => updateQuantity(item.dishId, item.quantity + 1)}
                    className="h-8 w-8 rounded border border-gray-300 text-gray-700 disabled:opacity-50"
                  >+</button>
                  <button
                    type="button"
                    aria-label={`Remove ${item.dishName}`}
                    disabled={pendingDishId === item.dishId}
                    onClick={() => removeItem(item.dishId)}
                    className="ml-auto text-sm text-red-700 hover:underline disabled:opacity-50"
                  >Remove</button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="p-4 border-t border-gray-200 bg-white">
        {error && <p className="mb-2 text-sm text-red-700" role="alert">{error}</p>}
        <div className="flex justify-between mb-2">
          <span className="text-gray-600">Total</span>
          <span className="font-bold">₹{cart.total.toLocaleString('en-IN')}</span>
        </div>
        {cart.items.length > 0 && (
          <button onClick={onCheckout} className="w-full py-3 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 transition-colors">
            Checkout
          </button>
        )}
      </div>
    </section>
  );
}
