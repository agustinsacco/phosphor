import { useState } from 'react'
import { Text } from 'react-native'
import { Button, Buttons } from './actions'
import { ink, mono, s } from './primitives'

// Bound native text layout even for one unbroken line. Do not split a surrogate pair.
const pageSize = 8192
function boundary(text: string, offset: number) {
  const unit = text.charCodeAt(offset)
  return offset > 0 && unit >= 0xdc00 && unit <= 0xdfff ? offset - 1 : offset
}
function patchRuns(text: string, startsLine: boolean) {
  const runs: { text: string; color: string }[] = []
  for (const [index, line] of text.split('\n').entries()) {
    const ch = index === 0 && !startsLine ? '' : line[0]
    const color = ch === '+' ? ink.green : ch === '-' ? ink.danger : ink.secondary
    const content = (index > 0 ? '\n' : '') + line,
      last = runs[runs.length - 1]
    if (last?.color === color) last.text += content
    else runs.push({ color, text: content })
  }
  return runs.map((run, index) => (
    <Text key={index} style={{ color: run.color }}>
      {run.text}
    </Text>
  ))
}
/** Inert, selectable source; never interpret authored HTML, SVG, shell escapes or links. */
export function SourcePage({
  text,
  patch,
  tail,
}: {
  text: string
  patch?: boolean
  tail?: boolean
}) {
  const [selection, setSelection] = useState<number>(),
    pages = Math.max(1, Math.ceil(text.length / pageSize))
  const page = Math.min(selection ?? (tail ? pages - 1 : 0), pages - 1)
  const start = boundary(text, page * pageSize),
    end = boundary(text, Math.min(text.length, (page + 1) * pageSize))
  const visible = text.slice(start, end)
  return (
    <>
      {pages > 1 && (
        <>
          <Text style={s.secondary}>
            Page {page + 1} of {pages}
          </Text>
          <Buttons>
            <Button title="Previous page" disabled={!page} onPress={() => setSelection(page - 1)} />
            <Button
              title="Next page"
              disabled={page + 1 === pages}
              onPress={() => setSelection(page + 1)}
            />
            {tail && (
              <Button
                title="Latest"
                selected={selection === undefined}
                onPress={() => setSelection(undefined)}
              />
            )}
          </Buttons>
        </>
      )}
      <Text
        selectable
        dataDetectorType="none"
        style={[s.body, { fontFamily: mono, fontSize: 13, padding: 8, backgroundColor: ink.code }]}
      >
        {patch ? patchRuns(visible, !start || text[start - 1] === '\n') : visible}
      </Text>
    </>
  )
}
