import { describe, expect, it } from 'vitest'
import { REDACTED_PASSWORD, shellHistoryText } from './history-redact'

describe('shellHistoryText', () => {
  it('keeps ordinary code as it is', () => {
    for (const code of [
      'db.items.find({ a: 1 })',
      'db.getSiblingDB("admin").runCommand({ usersInfo: 1 })',
      'const authors = db.authors.find()',
      'db.items.aggregate([{ $match: { connected: true } }])'
    ]) {
      expect(shellHistoryText(code)).toBe(code)
    }
  })

  it('does not record code that handles passwords', () => {
    for (const code of [
      'db.createUser({ user: "u", pwd: "secret", roles: [] })',
      'db.updateUser("u", { pwd: "secret" })',
      'db.changeUserPassword("u", "secret")',
      'db.getSiblingDB("admin").auth("u", "secret")',
      'db.auth ("u", "secret")',
      'connect("mongodb://u:secret@host/db")',
      'new Mongo("mongodb://host")',
      'db.runCommand({ createUser: "u", pwd: "secret", roles: [] })',
      'db.adminCommand({ updateUser: "u", pwd: passwordPrompt() })'
    ]) {
      expect(shellHistoryText(code), code).toBeNull()
    }
  })

  it('replaces the password of connection strings', () => {
    expect(
      shellHistoryText('const uri = "mongodb+srv://user:s3cr%40t@cluster.example.net/db"')
    ).toBe(`const uri = "mongodb+srv://user:${REDACTED_PASSWORD}@cluster.example.net/db"`)
    expect(shellHistoryText("print('mongodb://user:secret@h1,h2/db')")).toBe(
      `print('mongodb://user:${REDACTED_PASSWORD}@h1,h2/db')`
    )
    expect(shellHistoryText('"mongodb://host:27017/db"')).toBe('"mongodb://host:27017/db"')
  })
})
