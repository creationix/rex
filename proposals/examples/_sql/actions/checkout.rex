unless _user do
  return {error: "Sign in first"}
end
cart = sql("my-cart", {user: _user})
unless cart.0 do
  return {error: "Your cart is empty"}
end
res = http.fetch("https://api.stripe.com/v1/checkout/sessions", {
  method: "POST"
  headers: {authorization: `Bearer ${secrets.stripe}`}
  body: json.stringify({items: cart})
})
unless res.status == 200 do
  return {error: "Payment provider unavailable"}
end
session = json.parse(res.body)
unless session.id and session.url do
  return {error: "Unexpected answer from the payment provider"}
end
sql("save-checkout", {user: _user, session: session.id})
{url: session.url}
