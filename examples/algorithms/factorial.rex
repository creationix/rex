// Calculate factorials up to max (default 10)
// rex run examples/algorithms/factorial.rex
// rex run examples/algorithms/factorial.rex max=15

extern mut max: int | none
max = max or 10

factorials = []
i = 0
n = 0
fact = 1
while n <= max do
  factorials.push(fact)
  i += 1
  n += 1
  fact *= n
end

factorials
