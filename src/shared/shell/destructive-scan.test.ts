import { describe, expect, it } from 'vitest'
import {
  DESTRUCTIVE_COMMANDS,
  DESTRUCTIVE_METHODS,
  DESTRUCTIVE_NAMES,
  DESTRUCTIVE_STAGES,
  findDestructiveCalls
} from './destructive-scan'

const names = (code: string): string[] => findDestructiveCalls(code).map((call) => call.name)

describe('findDestructiveCalls', () => {
  it('returns nothing for empty or harmless code', () => {
    expect(findDestructiveCalls('')).toEqual([])
    expect(findDestructiveCalls('   \n  ')).toEqual([])
    expect(findDestructiveCalls('db.users.find({ age: { $gt: 3 } }).limit(10)')).toEqual([])
  })

  it('finds every destructive method called as a member', () => {
    for (const method of DESTRUCTIVE_METHODS) {
      expect(names(`db.coll.${method}({})`)).toEqual([method])
    }
    expect(names('db.dropDatabase()')).toEqual(['dropDatabase'])
    expect(names("db.getCollection('a').drop()")).toEqual(['drop'])
    expect(names('await db.c.deleteMany({})')).toEqual(['deleteMany'])
  })

  it('reports 1-based lines, unique by name, in order of first appearance', () => {
    const code = ['db.a.find()', 'db.a.deleteOne({})', 'db.b.drop()', 'db.c.deleteOne({})'].join(
      '\n'
    )
    expect(findDestructiveCalls(code)).toEqual([
      { name: 'deleteOne', line: 2 },
      { name: 'drop', line: 3 }
    ])
  })

  it('accepts whitespace, newlines and optional chaining around the call', () => {
    expect(names('db.c\n  .drop ()')).toEqual(['drop'])
    expect(names('db.c?.drop()')).toEqual(['drop'])
    expect(names('db.c.drop?.()')).toEqual(['drop'])
  })

  it('counts computed string members', () => {
    expect(names('db.c["drop"]()')).toEqual(['drop'])
    expect(names("db['c']['deleteMany']({})")).toEqual(['deleteMany'])
    expect(names('db.c?.["remove"]({})')).toEqual(['remove'])
  })

  it('does not count a member without call parentheses', () => {
    expect(names('const f = db.c.drop')).toEqual([])
    expect(names('typeof db.c.deleteMany')).toEqual([])
    expect(names('db.c["drop"]')).toEqual([])
  })

  it('does not count a bare function call', () => {
    expect(names('drop()')).toEqual([])
    expect(names('function remove(x) { return x } remove(1)')).toEqual([])
  })

  it('does not count similar names', () => {
    expect(names('db.c.dropped()')).toEqual([])
    expect(names('db.c.myDrop()')).toEqual([])
    expect(names('$(".x").dropdown()')).toEqual([])
    expect(names('db.c.updateOne({}, { $set: { a: 1 } })')).toEqual([])
    expect(names('const dropped = 1; let deleteManyCount = 2')).toEqual([])
  })

  it('skips comments', () => {
    expect(names('// db.c.drop()\ndb.c.find()')).toEqual([])
    expect(names('/* db.c.drop()\n db.dropDatabase() */ db.c.find()')).toEqual([])
    expect(names('db.c.find() // then { $out: "x" }')).toEqual([])
  })

  it('skips string values', () => {
    expect(names('print("drop the table")')).toEqual([])
    expect(names("print('db.c.drop()')")).toEqual([])
    expect(names('print("$out")')).toEqual([])
    expect(names('const stage = "$merge"')).toEqual([])
    expect(names('db.c.find({ name: "$out" })')).toEqual([])
  })

  it('skips template literal text but scans its expressions', () => {
    expect(names('print(`db.c.drop() and { $out: 1 }`)')).toEqual([])
    expect(names('print(`result: ${db.c.deleteMany({}).deletedCount}`)')).toEqual(['deleteMany'])
  })

  it('finds $out and $merge stages as identifier, string and computed keys', () => {
    expect(names('db.c.aggregate([{ $match: {} }, { $out: "copy" }])')).toEqual(['$out'])
    expect(names('db.c.aggregate([{ "$merge": { into: "x" } }])')).toEqual(['$merge'])
    expect(names("db.c.aggregate([{ '$out': 'x' }])")).toEqual(['$out'])
    expect(names('db.c.aggregate([{ ["$out"]: "x" }])')).toEqual(['$out'])
    expect(names('const pipeline = [\n  { $group: { _id: 1 } },\n  { $merge: "x" }\n]')).toEqual([
      '$merge'
    ])
    expect(findDestructiveCalls('const p = [\n{ $out: "x" }]')).toEqual([{ name: '$out', line: 2 }])
  })

  it('finds $out as a non-first key of a stage document', () => {
    expect(names('db.c.aggregate([{ a: 1, $out: "x" }])')).toEqual(['$out'])
  })

  it('finds destructive commands in runCommand / adminCommand', () => {
    expect(names('db.runCommand({ drop: "c" })')).toEqual(['drop'])
    expect(names('db.runCommand({ "delete": "c", deletes: [] })')).toEqual(['delete'])
    expect(names('db.runCommand({ delete: "c", deletes: [] })')).toEqual(['delete'])
    expect(names('db.adminCommand({ shutdown: 1 })')).toEqual(['shutdown'])
    expect(names("db.adminCommand('shutdown')")).toEqual(['shutdown'])
    expect(names('db.runCommand({ dropDatabase: 1 })')).toEqual(['dropDatabase'])
    expect(names('db.runCommand({ dropIndexes: "c", index: "*" })')).toEqual(['dropIndexes'])
    expect(names("db.getSiblingDB('admin')['adminCommand']({ shutdown: 1 })")).toEqual(['shutdown'])
    expect(names('await db.runCommand?.({ drop: "c" })')).toEqual(['drop'])
  })

  it('ignores read commands and destructive names that are not the first key', () => {
    expect(names('db.runCommand({ ping: 1 })')).toEqual([])
    expect(names('db.runCommand({ find: "c", filter: { drop: 1 } })')).toEqual([])
    expect(names('db.adminCommand({ listDatabases: 1, shutdown: 1 })')).toEqual([])
    expect(names('db.runCommand(cmd)')).toEqual([])
    expect(names('db.runCommand("ping")')).toEqual([])
  })

  it('finds several kinds in one script', () => {
    const code = [
      '// cleanup',
      'db.logs.deleteMany({ old: true })',
      'db.tmp.drop()',
      'db.c.aggregate([{ $merge: "x" }])',
      'db.adminCommand({ shutdown: 1 })'
    ].join('\n')
    expect(findDestructiveCalls(code)).toEqual([
      { name: 'deleteMany', line: 2 },
      { name: 'drop', line: 3 },
      { name: '$merge', line: 4 },
      { name: 'shutdown', line: 5 }
    ])
  })

  it('scans incomplete code up to the error and never throws', () => {
    expect(names('db.c.drop()\nprint("unterminated')).toEqual(['drop'])
    expect(names('db.c.deleteMany({}); /* open comment')).toEqual(['deleteMany'])
    expect(names('db.c.drop(')).toEqual(['drop'])
    expect(names('db.c.drop')).toEqual([])
    expect(names('db.c.aggregate([{ $out')).toEqual([])
    expect(names('`open template ${db.c.remove(')).toEqual(['remove'])
    expect(() => findDestructiveCalls('@@@ ### \\u')).not.toThrow()
    expect(() => findDestructiveCalls('db.runCommand(')).not.toThrow()
    expect(() => findDestructiveCalls('db.runCommand({')).not.toThrow()
    expect(() => findDestructiveCalls('x["')).not.toThrow()
  })

  it('handles regex literals without misreading them', () => {
    expect(names('db.c.find({ a: /drop()/ })')).toEqual([])
    expect(names('const r = /\\.drop\\(/; db.c.find()')).toEqual([])
  })

  it('exports the list of names', () => {
    expect(DESTRUCTIVE_NAMES).toEqual(expect.arrayContaining([...DESTRUCTIVE_METHODS]))
    expect(DESTRUCTIVE_NAMES).toEqual(expect.arrayContaining([...DESTRUCTIVE_STAGES]))
    expect(DESTRUCTIVE_NAMES).toEqual(expect.arrayContaining([...DESTRUCTIVE_COMMANDS]))
    expect(new Set(DESTRUCTIVE_NAMES).size).toBe(DESTRUCTIVE_NAMES.length)
  })
})
