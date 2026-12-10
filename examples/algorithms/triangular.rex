// Calculate triangular numbers up to max (default 100)
// rex run examples/algorithms/triangular.rex
// rex run examples/algorithms/triangular.rex max=200

extern mut max: int | none
max = max or 100

triangles = []
i = 0
n = 1
sum = 0
while sum <= max do
  sum += n
  triangles.push(sum)
  i += 1
  n += 1
end

triangles
