// The sums behind the free calculators. Pure functions, so they can be tested and used anywhere.
const cents = (n: number): number => Math.round(n * 100) / 100;

export interface RtoInput { codOrders: number; codRate: number; prepaidOrders: number; prepaidRate: number; forward: number; back: number; packing: number; stock: number; fewer: number }
/** Parcels that come back undelivered in a month, what they cost, and what fewer of them would save. Rates in %. */
export function rtoCost(i: RtoInput) {
  const parcels = (i.codOrders * i.codRate + i.prepaidOrders * i.prepaidRate) / 100;
  const each = i.forward + i.back + i.packing + i.stock;
  const orders = i.codOrders + i.prepaidOrders;
  return { parcels: Math.round(parcels), rate: orders ? parcels / orders : 0, each: cents(each), month: cents(parcels * each), year: cents(parcels * each * 12), saved: cents((parcels * each * i.fewer) / 100) };
}

/** Tax on top of a price, or taken out of a price that includes it. Inside one state it is split in two halves. */
export function gst(amount: number, rate: number, included: boolean, sameState: boolean) {
  const net = included ? amount / (1 + rate / 100) : amount;
  const tax = cents(included ? amount - net : (amount * rate) / 100);
  const half = cents(tax / 2);
  return { net: cents(net), tax, total: cents(included ? amount : amount + tax), cgst: sameState ? half : 0, sgst: sameState ? cents(tax - half) : 0, igst: sameState ? 0 : tax };
}

/** A percentage off, then a second one off what is left, then an amount. Never below zero. */
export function discount(price: number, first: number, second = 0, amount = 0) {
  const pay = cents(Math.max(0, price * (1 - first / 100) * (1 - second / 100) - amount));
  return { pay, saved: cents(price - pay), percent: price > 0 ? cents(((price - pay) / price) * 100) : 0 };
}
/** Profit on one sale, before and after a discount, and how many more sales make up for it. */
export function discountProfit(price: number, pay: number, cost: number) {
  const [before, after] = [cents(price - cost), cents(pay - cost)];
  return { before, after, moreSales: after > 0 && before > 0 ? cents((before / after - 1) * 100) : null };
}

/** What a customer is worth: orders a year × years × order value, and the part that is profit. */
export function lifetimeValue(order: number, perYear: number, years: number, margin: number, acquire: number) {
  const revenue = cents(order * perYear * years);
  const profit = cents((revenue * margin) / 100);
  return { revenue, profit, ratio: acquire > 0 ? cents(profit / acquire) : null, paidBackAfter: order * margin > 0 && acquire > 0 ? Math.ceil(acquire / ((order * margin) / 100)) : null };
}

export interface ShippingInput { grams: number; length: number; width: number; height: number; divisor: number; first: number; next: number; cod: number; codPercent: number; value: number; tax: number }
/** Couriers charge for weight or size, whichever is more, in steps of half a kilo. Sizes in cm. */
export function shippingCost(i: ShippingInput) {
  const size = (i.length * i.width * i.height) / i.divisor;
  const charged = Math.max(0.5, Math.ceil(Math.max(i.grams / 1000, size) * 2 - 1e-9) / 2);
  const freight = i.first + (charged / 0.5 - 1) * i.next;
  const cash = Math.max(i.cod, (i.value * i.codPercent) / 100);
  const tax = ((freight + cash) * i.tax) / 100;
  return { size: cents(size), charged, freight: cents(freight), cash: cents(cash), tax: cents(tax), total: cents(freight + cash + tax) };
}
/** A link that opens WhatsApp with a message ready to send. */
export const whatsappLink = (phone: string, text: string): string | null => {
  const d = phone.replace(/\D/g, "");
  return d.length >= 8 && d.length <= 15 ? `https://wa.me/${d}${text.trim() ? `?text=${encodeURIComponent(text.trim())}` : ""}` : null;
};
