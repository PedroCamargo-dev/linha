/** does `target` already reach `from`? used to refuse feedback loops */
export function reaches(from: string, target: string, edges: Array<[string, string]>): boolean {
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length) {
    const cur = stack.pop() as string
    if (cur === target) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const [a, b] of edges) if (a === cur) stack.push(b)
  }
  return false
}
