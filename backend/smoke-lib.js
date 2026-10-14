/**
 * Общий харнесс смоук-тестов (api/check/итог). Один источник для всех скриптов:
 * раньше каждый определял свой `api()` с разной сериализацией тела и своим базовым URL.
 * Запуск: node <smoke>.js [baseUrl]  (по умолчанию BASE_URL или localhost:3000)
 */
const BASE = process.argv[2] || process.env.SMOKE_BASE_URL || 'http://localhost:3000'

async function api(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined && body !== null ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}

const results = []
const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' :: ' + extra}`)

function report() {
  console.log(results.join('\n'))
  const failed = results.filter(r => r.startsWith('FAIL')).length
  console.log(`\n${results.length - failed}/${results.length} passed`)
  process.exit(failed ? 1 : 0)
}

module.exports = { BASE, api, check, report }
