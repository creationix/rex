// @signed-in
// A Rex action is not one transaction, so this records what it's about to do before calling out, and what
// came of it after. If the run stops in between, start-checkout's row says so, and as the checkout's id
// is the provider's idempotency key, the checkout can be sent again without making a second payment.
cart = sql("my-cart", {user: _user})
unless cart.0 do
  return {error: "Your cart is empty"}
end
unless key = secrets.pay do
  refuse("Payments aren't set up at this address")
end
checkout = sql.run("start-checkout", {user: _user}).lastInsertRowid
unless checkout do refuse("Couldn't start the checkout") end

res = http.fetch("https://api.pay.example/v1/checkouts", {
  method: "POST"
  headers: {
    authorization: `Bearer ${key}`
    content-type: "application/json"
    idempotency-key: `checkout-${checkout}`
  }
  body: json.stringify({reference: checkout, items: cart})
})
session = res.status == 200 and json.parse(res.body)
unless session and session.id and session.url do
  sql.run("fail-checkout", {checkout: checkout})
  status = 502
  return {error: "The payment provider didn't answer as expected"}
end
sql.run("save-checkout", {checkout: checkout, session: `${session.id}`})
{url: session.url}
