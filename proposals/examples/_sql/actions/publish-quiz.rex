// @signed-in
// A quiz arrives as one nested document. Checking every question in it is a loop over JSON, which is
// awkward in SQL; storing it is one statement, in insert-quiz.sql, which is `-- @internal`.
type Question = {prompt: str, choices: [str], answer: int}
extern title: str
extern questions: [Question]

unless title.size > 0 and title.size <= 100 do
  refuse("A quiz needs a title, of at most 100 letters")
end
unless questions.size > 0 and questions.size <= 50 do
  refuse("A quiz has from 1 to 50 questions")
end
for i, q in questions do
  n = i + 1
  unless q.prompt.size > 0 and q.prompt.size <= 500 do
    refuse(`Question ${n} needs text, of at most 500 letters`)
  end
  unless q.choices.size >= 2 and q.choices.size <= 6 do
    refuse(`Question ${n} needs from 2 to 6 choices`)
  end
  seen = {}
  for choice in q.choices do
    unless choice.size > 0 do refuse(`Question ${n} has an empty choice`) end
    when seen.(choice) do refuse(`Question ${n} has "${choice}" twice`) end
    seen.(choice) = true
  end
  unless q.answer >= 0 and q.answer < q.choices.size do
    refuse(`Question ${n}'s answer isn't one of its choices`)
  end
end

saved = sql.run("insert-quiz", {owner: _user, title: title, questions: json.stringify(questions)})
{id: saved.lastInsertRowid}
