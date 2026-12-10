// @signed-in
extern slug: str
extern title: str
extern body: str

unless slug.size <= 60 do
  refuse("A slug is at most 60 letters")
end
when sql("article", {slug: slug}).0 do
  status = 409
  return {error: "That slug is taken"}
end
sql.run("insert-article", {slug: slug, title: title, body: body, author: _user})
{ok: true, slug: slug}
