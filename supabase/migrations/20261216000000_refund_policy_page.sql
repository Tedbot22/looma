-- 20261216000000_refund_policy_page.sql
-- Adds an editable "Refund Policy" page (Admin, then Store, lets the owner change it). Does nothing if it already exists.

insert into public.site_pages (slug, title, content)
values (
  'refund-policy',
  'Refund Policy',
$policy$We want you to be happy with every piece. Because each item is second-hand and usually one of a kind, please read how returns and refunds work.

## How long you have
You can ask for a return or refund within **3 days of delivery**. After that we can't accept a request. Make the request from your order page: open the order and choose **Return or report a problem**.

## What we accept
- The item is not what you ordered, or is not as described or pictured.
- The item arrived damaged, or has a flaw that was not shown in the listing.
- The size is wrong or does not fit, if the item is unworn, unwashed and in the same condition you received it.
- A change of mind, if the item is unworn, unwashed and still has any tags it came with. We decide these case by case.

Please add clear photos when something is damaged, wrong or not as described. It helps us decide faster.

## What we can't accept
- Items that have been worn, washed, altered or damaged after delivery.
- Requests made after the 3-day period.
- Items marked as final sale in the listing.

## What happens next
- We review your request and tell you the result by notification and email, and on your order page.
- If it is approved, we will contact you about how to send the item back or have it collected.
- You can choose a refund or an exchange. Exchanges depend on what is in stock.

## Your refund
- Refunds go back to the way you paid, once we have checked the item. Bank and card processing can take a few business days after we pay it out.
- Delivery fees are refunded only when the problem was our mistake (for example a wrong or damaged item).
- Vouchers used on the order are not paid out as cash.

## Cancelling before delivery
You can cancel an order from your order page before it goes out for delivery. If you already paid, the payment is refunded to you.

Questions? Use the help chat in the corner of the store and we will sort it out.$policy$
)
on conflict (slug) do nothing;
