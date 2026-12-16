import { describe, expect, it } from 'vitest'
import { QUERY_CODE_LANGUAGES } from '../../query/code/index'
import { buildAggregateShellCode } from '../shell-code'
import { buildAggregateCode } from './index'
import { allOptions, comments, noOptions, target } from './test-helpers'

const stages = [
  { operator: '$match', body: '{ _id: ObjectId("5f1d7f3e9b1e8b3a2c4d5e6f") }' },
  { operator: '$group', body: '{ _id: ' },
  { operator: '$limit', body: '5' }
]

describe('buildAggregateCode', () => {
  it('uses the shell code for the shell', () => {
    expect(buildAggregateCode('shell', target, stages, comments)).toBe(
      buildAggregateShellCode(target, stages)
    )
  })

  it('parses the stages for the driver languages', () => {
    const node = buildAggregateCode('node', target, stages, comments)
    expect(node).toContain("{ $match: { _id: new ObjectId('5f1d7f3e9b1e8b3a2c4d5e6f') } },")
    expect(node).toContain('    // Stage 2 ($group) has a syntax error.\n    { $limit: 5 }')
    expect(buildAggregateCode('python', target, stages, comments)).toContain(
      '    # Stage 2 ($group) has a syntax error.'
    )
  })

  it('generates code for every language', () => {
    for (const language of QUERY_CODE_LANGUAGES) {
      const code = buildAggregateCode(language, target, stages, comments)
      expect(code).toContain('5f1d7f3e9b1e8b3a2c4d5e6f')
      if (language !== 'shell') {
        expect(code).toContain('Replace with your connection string.')
        expect(code).toContain('Stage 2 ($group) has a syntax error.')
      }
    }
  })

  it('passes the options to every language', () => {
    expect(buildAggregateCode('shell', target, stages, comments, allOptions)).toBe(
      buildAggregateShellCode(target, stages, allOptions)
    )
    for (const language of QUERY_CODE_LANGUAGES) {
      const plain = buildAggregateCode(language, target, stages, comments)
      expect(buildAggregateCode(language, target, stages, comments, noOptions)).toBe(plain)
      const code = buildAggregateCode(language, target, stages, comments, allOptions)
      expect(code).not.toBe(plain)
      expect(code).toContain('status_1')
    }
  })

  it('handles an empty pipeline', () => {
    expect(buildAggregateCode('shell', target, [], comments)).toContain('.aggregate([])')
    expect(buildAggregateCode('node', target, [], comments)).toContain('const pipeline = []')
  })
})
