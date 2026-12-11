// The payment provider calls this when a payment completes, signing the body with a secret the two share.
// mark-paid.sql is `-- @internal`: only a Rex action may call it, so this check can't be stepped around.
key = secrets.pay-webhook
sent = request.headers.x-signature
unless key and sent and crypto.equal(crypto.hmac(key, request.body), sent) do
  refuse("The signature doesn't match")
end
event = json.parse(request.body)
when event.type == "checkout.completed" do
  sql.run("mark-paid", {session: `${event.session}`})
end
{ok: true}
