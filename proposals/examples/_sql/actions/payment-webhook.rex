// @raw
// The payment provider calls this when a payment completes. It signs the time and the body with a secret
// the two share, and may send the same event more than once, so mark-paid.sql changes nothing the second
// time. mark-paid is `-- @internal`: only a Rex action may call it, so these checks can't be stepped around.
key = secrets.pay-webhook
sent = request.headers.x-signature
stamp = request.headers.x-timestamp
unless key and sent and stamp and crypto.equal(crypto.hmac(key, `${stamp}.${request.body}`), sent) do
  refuse("The signature doesn't match")
end
// Signed, so the timestamp is the provider's own. An old one is a delivery played back.
at = isInteger(json.parse(stamp))
unless at and time.now() - at <= 300 do
  refuse("The delivery is more than five minutes old")
end
event = json.parse(request.body)
when event.type == "checkout.completed" do
  sql.run("mark-paid", {session: `${event.session}`})
end
{ok: true}
