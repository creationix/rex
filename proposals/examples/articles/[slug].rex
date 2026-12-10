article = sql("article", {slug: params.slug}).0
unless article and article.title do
  status = 404
  return layout("Not found", html`<h1>No article called ${params.slug}</h1>`)
end
layout(article.title, html`
  <h1>${article.title}</h1>
  ${html.raw(markdown.render(`${article.body}`))}
`)
