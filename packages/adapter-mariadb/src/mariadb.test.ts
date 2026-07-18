import type * as mariadb from 'mariadb'
import { describe, expect, test, vi } from 'vitest'

import {
  inferCapabilities,
  normalizeConnectionConfig,
  PrismaMariaDbAdapter,
  PrismaMariaDbAdapterFactory,
  rewriteConnectionString,
} from './mariadb'

const query = { sql: 'SELECT 1', args: [], argTypes: [] }

function mockPool() {
  const execute = vi.fn().mockResolvedValue([])
  const query = vi.fn().mockResolvedValue([])
  const pool = { execute, query } as unknown as mariadb.Pool
  return { execute, pool, query }
}

describe('protocol selection', () => {
  test('uses the binary protocol by default', async () => {
    const { execute, pool, query: textQuery } = mockPool()
    const adapter = new PrismaMariaDbAdapter(pool, { supportsRelationJoins: false })

    await adapter.queryRaw(query)

    expect(execute).toHaveBeenCalledOnce()
    expect(textQuery).not.toHaveBeenCalled()
  })

  test('uses the text protocol when configured', async () => {
    const { execute, pool, query: textQuery } = mockPool()
    const adapter = new PrismaMariaDbAdapter(pool, { supportsRelationJoins: false }, { useTextProtocol: true })

    await adapter.queryRaw(query)

    expect(textQuery).toHaveBeenCalledOnce()
    expect(execute).not.toHaveBeenCalled()
  })
})

describe.each([
  ['8.0.12', { supportsRelationJoins: false }],
  ['8.0.13', { supportsRelationJoins: true }],
  ['8.1.0', { supportsRelationJoins: true }],
  ['8.4.5', { supportsRelationJoins: true }],
  ['8.4.13', { supportsRelationJoins: true }],
  ['11.4.7-MariaDB-ubu2404', { supportsRelationJoins: false }],
])('infer capabilities for %s', (version, capabilities) => {
  test(`inferCapabilities(${version})`, () => {
    expect(inferCapabilities(version)).toEqual(capabilities)
  })
})

describe('rewriteConnectionString', () => {
  test('should rewrite mysql:// to mariadb://', () => {
    const input = 'mysql://user:password@localhost:3306/database?ssl=true&connectionLimit=10&charset=utf8mb4'
    const expected = 'mariadb://user:password@localhost:3306/database?ssl=true&connectionLimit=10&charset=utf8mb4'
    expect(rewriteConnectionString(input)).toBe(expected)
  })

  test('should preserve mariadb:// connection strings', () => {
    const input = 'mariadb://user:pass@localhost:3306/db'
    expect(rewriteConnectionString(input)).toBe(input)
  })

  test('should preserve configuration objects', () => {
    const config = {
      host: 'localhost',
      port: 3306,
      user: 'user',
      password: 'pass',
      database: 'db',
    }
    expect(rewriteConnectionString(config)).toBe(config)
  })
})

describe('normalizeConnectionConfig', () => {
  test('disables the prepare cache by default for configuration objects', () => {
    expect(normalizeConnectionConfig({ host: 'localhost', connectionLimit: 12 })).toEqual({
      host: 'localhost',
      connectionLimit: 12,
      prepareCacheLength: 0,
    })
  })

  test('preserves an explicit prepare cache length', () => {
    expect(normalizeConnectionConfig({ host: 'localhost', prepareCacheLength: 42 })).toEqual({
      host: 'localhost',
      prepareCacheLength: 42,
    })
  })

  test('rewrites mysql URLs and disables the prepare cache by default', () => {
    expect(normalizeConnectionConfig('mysql://user:password@localhost:3306/database?connectionLimit=10')).toBe(
      'mariadb://user:password@localhost:3306/database?connectionLimit=10&prepareCacheLength=0',
    )
  })

  test('preserves an explicit prepare cache length in URLs', () => {
    expect(normalizeConnectionConfig('mariadb://user:password@localhost/database?prepareCacheLength=42')).toBe(
      'mariadb://user:password@localhost/database?prepareCacheLength=42',
    )
  })
})

describe('credential sanitization', () => {
  test('connection string parse error should not expose password', async () => {
    const secretPassword = 'super_secret_password_12345'
    // IPv6 address in brackets - causes parse error in mariadb driver
    const connectionString = `mariadb://user:${secretPassword}@[64:ff9b::23be:d64c]/db`

    const factory = new PrismaMariaDbAdapterFactory(connectionString)

    try {
      await factory.connect()
      expect.fail('Expected connection to fail')
    } catch (error) {
      const errorMessage = String(error)
      expect(errorMessage).not.toContain(secretPassword)
    }
  })
})
