import { describe, expect, it } from 'vitest'
import { allOptions, diskOnly, hintDocument, noOptions, target } from './code/test-helpers'
import { buildAggregateShellCode } from './shell-code'

const stages = [
  { operator: '$match', body: '{ status: "A" }' },
  { operator: '$group', body: '{ _id: ' }
]

const head = 'db.getSiblingDB("shop").getCollection("orders").aggregate(['
const pipeline = [
  head,
  '  {',
  '    $match: {',
  '      status: "A"',
  '    }',
  '  },',
  '  {',
  '    $group: { _id:',
  '  }',
  ']'
].join('\n')

describe('buildAggregateShellCode', () => {
  it('prints the pipeline, keeping a stage that does not parse as typed', () => {
    expect(buildAggregateShellCode(target, stages)).toBe(`${pipeline})`)
    expect(buildAggregateShellCode(target, [])).toBe(`${head}])`)
  })

  it('leaves the code unchanged without options to write', () => {
    expect(buildAggregateShellCode(target, stages, undefined)).toBe(`${pipeline})`)
    expect(buildAggregateShellCode(target, stages, noOptions)).toBe(`${pipeline})`)
  })

  it('writes short options on the line of the closing bracket', () => {
    expect(buildAggregateShellCode(target, stages, diskOnly)).toBe(
      `${pipeline}, { allowDiskUse: true })`
    )
  })

  it('writes every option, one per line when they are long', () => {
    expect(buildAggregateShellCode(target, stages, allOptions)).toBe(
      [
        `${pipeline}, {`,
        '  allowDiskUse: true,',
        '  collation: {',
        '    locale: "en",',
        '    strength: 2',
        '  },',
        '  hint: "status_1",',
        '  let: {',
        '    since: ISODate("2024-01-02T03:04:05.000Z")',
        '  },',
        '  bypassDocumentValidation: true',
        '})'
      ].join('\n')
    )
    expect(buildAggregateShellCode(target, stages, hintDocument)).toContain(
      ['  hint: {', '    status: 1,', '    at: -1', '  },'].join('\n')
    )
  })
})
