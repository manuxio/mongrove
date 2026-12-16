import { describe, expect, it } from 'vitest'
import { parseUnauthorizedMessage } from './unauthorized'

describe('parseUnauthorizedMessage', () => {
  it('reads the command and database of a privilege error', () => {
    expect(
      parseUnauthorizedMessage(
        'not authorized on sales to execute command { find: "orders", filter: {}, $db: "sales" }'
      )
    ).toEqual({ command: 'find', database: 'sales', needsAuthentication: false })
    expect(
      parseUnauthorizedMessage('not authorized on admin to execute command { usersInfo: 1 }')
    ).toEqual({ command: 'usersInfo', database: 'admin', needsAuthentication: false })
  })

  it('recognises a missing authentication', () => {
    expect(parseUnauthorizedMessage('Command find requires authentication')).toEqual({
      command: 'find',
      database: null,
      needsAuthentication: true
    })
  })

  it('returns nothing for other messages', () => {
    expect(parseUnauthorizedMessage('something else')).toEqual({
      command: null,
      database: null,
      needsAuthentication: false
    })
  })
})
