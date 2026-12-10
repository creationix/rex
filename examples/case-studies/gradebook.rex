// Gradebook case study — analyze student scores across subjects
// rex examples/case-studies/gradebook.rex

// Some config options can be passed in via the CLI
// So we need to define them here so the CLI knows what inputs this script supports
// This will enable auto-complete and type checking for these variables
extern mut pass-threshold: int | none
extern mut max-grade: int | none

// This should infer type integer without none
pass-threshold = pass-threshold or 60
// same here
max-grade = max-grade or 100

bonus: int = 10

students = [
  { name: "Alice" scores: { math: 92 science: 88 english: 95 history: 78 } }
  { name: "Bob" scores: { math: 45 science: 62 english: 58 history: 71 } }
  { name: "Carol" scores: { math: 73 science: 81 english: 69 history: 84 } }
  { name: "Dave" scores: { math: 88 science: 55 english: 91 history: 63 } }
  { name: "Eve" scores: { math: 100 science: 97 english: 99 history: 96 } }
]

subjects = [ k for k of students.0.scores ]
type Grade = { raw: int curved: int }
results: [{ name: str average: num grades: { *: Grade } }] = []

for student in students do
  total = 0
  count = 0
  grades: { *: Grade } = {}

  for subj, score in student.scores do
    curved = score + bonus
    when curved > max-grade do
      curved = max-grade
    end

    grades.(subj) = { raw: score curved: curved }
    total += curved
    count += 1
  end

  avg = total / count
  results.push({ name: student.name average: avg grades: grades })
end

honors = [ r.average >= 85 and r.name for r in results ]

at-risk = []
for student in results do
  failed = false
  for subj, detail in student.grades do
    unless detail.curved >= pass-threshold do
      failed = true
    end
  end
  when failed == true do
    at-risk.push(student.name)
  end
end

subject-averages = {}
for subj in subjects do
  sum = 0
  for student in results do
    sum += student.grades.(subj).curved
  end
  subject-averages.(subj) = sum / results.size
end

class-total = 0
for r in results do
  class-total += r.average
end
class-avg = class-total / results.size

{
  honors: honors
  at-risk: at-risk
  subject-averages: subject-averages
  class-average: class-avg
  student-count: results.size
}
