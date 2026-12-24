import React, { useState } from 'react';
import { useApp } from './store';
import { placeOrder, previewOrder } from './api';

export function OrderPreview() {
  const { cart, setCart } = useApp();
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<any>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [isPlacing, setIsPlacing] = useState(false);

  const handlePreview = async () => {
    if (cart.items.length === 0) return;
    setIsPreviewing(true);
    try {
      const result = await previewOrder({});
      setPreviewResult(result);
      setShowPreview(true);
    } catch (err: any) {
      alert(err.message || 'Preview failed');
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleConfirm = async () => {
    if (!previewResult?.confirmation_id) return;
    setIsPlacing(true);
    try {
      const result = await placeOrder({
        confirmation_id: previewResult.confirmation_id,
        reconfirmed: previewResult.requires_reconfirmation ? true : undefined,
      });
      setCart({
        id: null,
        userId: null,
        restaurantId: null,
        restaurantName: null,
        status: null,
        items: [],
        total: 0,
        itemCount: 0,
      });
      setPreviewResult(null);
      setShowPreview(false);
    } catch (err: any) {
      alert(err.message || 'Order placement failed');
    } finally {
      setIsPlacing(false);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-50 ${showPreview ? 'flex' : 'hidden'}`}
    >
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setShowPreview(false)} />
      <div className="absolute inset-y-0 right-0 w-full max-w-md p-4 bg-white shadow-2xl">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-bold text-gray-900">Order Preview</h2>
          <button
            onClick={() => setShowPreview(false)}
            className="text-gray-400 hover:text-gray-600"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-medium text-gray-600 mb-2">Items</h3>
            {cart.items.map((item) => (
              <div key={item.dishId} className="flex justify-between items-center mb-1">
                <span className="text-sm">{item.dishName} × {item.quantity}</span>
                <span className="text-sm font-medium">{item.lineTotal.toFixed(2)}</span>
              </div>
            ))}
          </div>

          <div className="border-t border-gray-200 pt-4">
            <div className="flex justify-between text-lg font-bold">
              <span>Total</span>
              <span>{previewResult?.total?.toFixed(2) || cart.total.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-sm text-gray-600 mt-1">
              <span>ETA</span>
              <span>{previewResult?.eta_minutes || 0} min</span>
            </div>
          </div>

          {previewResult?.requires_reconfirmation && (
            <div className="p-3 bg-orange-50 rounded border border-orange-200">
              <p className="text-sm text-orange-800">
                This order exceeds ₹2,000. Please confirm again to place it.
              </p>
            </div>
          )}

          <div className="flex gap-3 mt-6">
            <button
              onClick={handleConfirm}
              disabled={isPlacing || !previewResult}
              className="flex-1 py-3 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 disabled:bg-gray-300"
            >
              {isPlacing ? 'Placing...' : 'Confirm Order'}
            </button>
            <button
              onClick={() => setShowPreview(false)}
              className="flex-1 py-3 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300"
            >
              Back
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
