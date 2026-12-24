import React from 'react';
import { useApp } from './store';

export function CartDrawer({ onCheckout }: { onCheckout: () => void }) {
  const { cart } = useApp();

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-gray-200">
        <h2 className="text-lg font-bold text-gray-900">Cart</h2>
        <p className="text-xs text-gray-500 mt-1">{cart.itemCount} items</p>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {cart.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-gray-500">
            <span className="text-2xl">🛒</span>
            <p className="mt-2">Your cart is empty</p>
          </div>
        ) : (
          cart.items.map((item) => (
            <div key={item.dishId} className="flex justify-between items-start py-2 border-b border-gray-100">
              <div className="flex-1">
                <div className="font-medium text-gray-900">{item.dishName}</div>
                <div className="text-sm text-gray-600">
                  ₹{item.price.toLocaleString('en-IN')} × {item.quantity} = ₹{item.lineTotal.toLocaleString('en-IN')}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="p-4 border-t border-gray-200 bg-white">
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
    </div>
  );
}
