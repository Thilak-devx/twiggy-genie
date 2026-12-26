import React, { useEffect, useState } from 'react';
import { useApp } from './store';
import { approveOrderConfirmation, cancelOrder, placeOrder, previewOrder, ServerOrderPreview, trackOrder } from './api';

type Phase = 'idle' | 'loading' | 'pending' | 'high_value' | 'approved' | 'placing' | 'complete';

const rupees = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;

export function OrderPreview({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { setCart } = useApp();
  const [phase, setPhase] = useState<Phase>('idle');
  const [preview, setPreview] = useState<ServerOrderPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [orderStatus, setOrderStatus] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPhase('idle');
      setPreview(null);
      setError(null);
      setOrderId(null);
      setOrderStatus(null);
    }
  }, [isOpen]);

  const loadPreview = async () => {
    setPhase('loading');
    setError(null);
    try {
      setPreview(await previewOrder({}));
      setPhase('pending');
    } catch (err) {
      setPhase('idle');
      setError(err instanceof Error ? err.message : 'Could not load the order preview.');
    }
  };

  const placeApprovedOrder = async () => {
    if (!preview) return;
    setPhase('placing');
    setError(null);
    try {
      const result = await placeOrder({ confirmation_id: preview.confirmation_id });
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
      setOrderId(result.order_id);
      setOrderStatus(result.status);
      setPhase('complete');
    } catch (err) {
      setPhase('approved');
      setError(err instanceof Error ? err.message : 'Order placement failed.');
    }
  };

  const refreshOrderStatus = async () => {
    if (!orderId) return;
    setError(null);
    try {
      const result = await trackOrder({ order_id: orderId });
      setOrderStatus(result.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not track this order.');
    }
  };

  const cancelPlacedOrder = async () => {
    if (!orderId) return;
    setError(null);
    try {
      const result = await cancelOrder({ order_id: orderId });
      setOrderStatus(result.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel this order.');
    }
  };

  const approve = async (stage: 'INITIAL' | 'HIGH_VALUE') => {
    if (!preview) return;
    setError(null);
    try {
      const result = await approveOrderConfirmation(preview.confirmation_id, stage);
      if (result.requiresSecondApproval) {
        setPhase('high_value');
        return;
      }
      await placeApprovedOrder();
    } catch (err) {
      setPhase(stage === 'HIGH_VALUE' ? 'high_value' : 'pending');
      setError(err instanceof Error ? err.message : 'Approval failed.');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-labelledby="order-preview-title">
      <button
        type="button"
        aria-label="Close order preview"
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onClose}
        disabled={phase === 'loading' || phase === 'placing'}
      />
      <section className="relative ml-auto flex h-full w-full max-w-md flex-col overflow-y-auto bg-white p-5 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 id="order-preview-title" className="text-lg font-bold text-gray-900">Order preview</h2>
          <button type="button" onClick={onClose} className="text-gray-500 hover:text-gray-900" aria-label="Close">✕</button>
        </div>

        {phase === 'idle' || phase === 'loading' ? (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">Load the current cart, prices, restaurant, and delivery address from the server.</p>
            <button
              type="button"
              onClick={loadPreview}
              disabled={phase === 'loading'}
              className="w-full rounded-lg bg-blue-600 py-3 font-semibold text-white hover:bg-blue-700 disabled:bg-gray-300"
            >
              {phase === 'loading' ? 'Loading preview…' : 'Get current order preview'}
            </button>
          </div>
        ) : null}

        {preview && phase !== 'complete' && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-gray-700">{preview.restaurant.name}</h3>
              <p className="text-xs text-gray-500">Restaurant {preview.restaurant.id}</p>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-medium text-gray-600">Items</h3>
              <div className="space-y-2">
                {preview.items.map((item) => (
                  <div key={item.dishId} className="flex justify-between gap-4 text-sm">
                    <span>{item.dishName} × {item.quantity}</span>
                    <span className="font-medium">{rupees(item.lineTotal)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1 border-t border-gray-200 pt-4">
              <div className="flex justify-between text-lg font-bold">
                <span>Total</span><span>{rupees(preview.total)}</span>
              </div>
              <div className="flex justify-between text-sm text-gray-600">
                <span>Estimated delivery</span><span>{preview.eta_minutes} min</span>
              </div>
              <div className="pt-2 text-sm text-gray-600">
                <span className="font-medium">Deliver to</span>
                <p>{preview.delivery_address}</p>
              </div>
              <p className="pt-1 text-xs text-gray-500">Preview expires {new Date(preview.expires_at).toLocaleString()}</p>
            </div>

            {phase === 'high_value' && (
              <div className="rounded border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900">
                This order is above ₹2,000. Confirm this amount once more to continue.
              </div>
            )}

            {phase === 'approved' && (
              <p className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-800">
                Approval is recorded. You can retry placement if the request failed.
              </p>
            )}

            {(phase === 'pending' || phase === 'high_value') && (
              <button
                type="button"
                onClick={() => approve(phase === 'high_value' ? 'HIGH_VALUE' : 'INITIAL')}
                className="w-full rounded-lg bg-blue-600 py-3 font-semibold text-white hover:bg-blue-700"
              >
                {phase === 'high_value' ? `Confirm ${rupees(preview.total)} order` : 'Approve order'}
              </button>
            )}

            {phase === 'approved' && (
              <button type="button" onClick={placeApprovedOrder} className="w-full rounded-lg bg-blue-600 py-3 font-semibold text-white hover:bg-blue-700">
                Retry order placement
              </button>
            )}

            {phase === 'placing' && <p className="text-center text-sm text-gray-600">Placing your order…</p>}
          </div>
        )}

        {phase === 'complete' && preview && (
          <div className="space-y-4" role="status">
            <h3 className="text-lg font-semibold text-green-700">Order placed successfully</h3>
            <p className="text-sm text-gray-700">Order {orderId} at {preview.restaurant.name}</p>
            <p className="text-sm text-gray-700">Order status: {orderStatus}</p>
            <p className="text-sm text-gray-700">Total {rupees(preview.total)} · estimated delivery {preview.eta_minutes} min</p>
            <button type="button" onClick={refreshOrderStatus} className="w-full rounded-lg border border-blue-600 py-3 font-semibold text-blue-700 hover:bg-blue-50">Track order</button>
            {orderStatus === 'PLACED' || orderStatus === 'ACCEPTED' ? (
              <button type="button" onClick={cancelPlacedOrder} className="w-full rounded-lg border border-red-600 py-3 font-semibold text-red-700 hover:bg-red-50">Cancel order</button>
            ) : null}
            <button type="button" onClick={onClose} className="w-full rounded-lg bg-blue-600 py-3 font-semibold text-white hover:bg-blue-700">Done</button>
          </div>
        )}

        {error && <p role="alert" className="mt-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      </section>
    </div>
  );
}
