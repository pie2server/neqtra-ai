interface RazorpayOrder {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
}

interface RazorpayWindow {
  open(): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayWindow;
  }
}

function loadScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('The Razorpay payment window could not be loaded.'));
    };
    document.head.appendChild(script);
  });
}

/** Opens Razorpay's payment window. Resolves to false when the customer closes it without paying. */
export async function payWithRazorpay(order: RazorpayOrder, description: string, email?: string): Promise<boolean> {
  await loadScript();
  return new Promise((resolve) => {
    new window.Razorpay!({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: 'Neqtra AI',
      description,
      prefill: { email },
      // The plan itself is switched on by Razorpay's signed message to the server, not here
      handler: () => resolve(true),
      modal: { ondismiss: () => resolve(false) },
    }).open();
  });
}
