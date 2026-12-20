import { readFile } from 'node:fs/promises'
import { expect, type Page } from '@playwright/test'
import { test } from './fixtures'

const picker = (page: Page) => page.getByRole('combobox', { name: 'Font' })
const caption = (page: Page) => page.getByLabel('Caption', { exact: true })
async function choose(page: Page, name: string) {
  await picker(page).click()
  await page.getByRole('option', { name: new RegExp(name) }).click()
}
async function download(page: Page, name: string) {
  const downloading = page.waitForEvent('download')
  await page.getByText(name, { exact: true }).click()
  return (await downloading).path()
}

test('a failed startup font can be retried without reloading the page', async ({ page, editorUrl }) => {
  await page.route('**/inter-latin-600-normal.woff', (route) => route.abort(), { times: 1 })
  await page.goto(editorUrl)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(picker(page)).toHaveValue('Inter')
  await expect(page.getByRole('button', { name: 'Export SVG' })).toBeEnabled()
})

test('only the default family blocks startup and a failed optional font can be retried', async ({
  page,
  editorUrl,
}) => {
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'fetch' && request.url().includes('.woff')) requests.push(request.url())
  })
  await page.goto(editorUrl)
  await expect(picker(page)).toHaveValue('Inter')
  expect(requests).toHaveLength(2)
  expect(requests.every((url) => url.includes('/inter-'))).toBe(true)
  await page.route('**/oswald-cyrillic-*.woff*', (route) => route.abort(), { times: 1 })
  await choose(page, 'Oswald')
  await expect(page.getByRole('alert')).toContainText('Oswald')
  await expect(picker(page)).toHaveValue('Inter')
  await choose(page, 'Oswald')
  await expect(picker(page)).toHaveValue('Oswald')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await choose(page, 'Inter')
  await choose(page, 'Oswald')
  await expect(picker(page)).toHaveValue('Oswald')
  expect(requests.filter((url) => url.includes('oswald-cyrillic'))).toHaveLength(2)
})

test('reopening a project loads its lettering before replacing the current design', async ({
  page,
  editorUrl,
}) => {
  await page.goto(editorUrl)
  await choose(page, 'Caveat')
  await expect(picker(page)).toHaveValue('Caveat')
  await caption(page).fill('Вело 42')
  const original = await download(page, 'Export SVG')
  await page.getByRole('button', { name: 'Project', exact: true }).click()
  const project = await download(page, 'Save project')
  await page.reload()
  await expect(caption(page)).toHaveValue('ALPINE CLUB')
  await page.route('**/caveat-cyrillic-*.woff*', (route) => route.abort(), { times: 1 })
  const input = page.getByLabel('Project file')
  await input.setInputFiles(project)
  await expect(page.getByRole('alert')).toContainText('Caveat')
  await expect(caption(page)).toHaveValue('ALPINE CLUB')
  await input.setInputFiles(project)
  await expect(picker(page)).toHaveValue('Caveat')
  await expect(caption(page)).toHaveValue('Вело 42')
  const reopened = await download(page, 'Export SVG')
  expect(await readFile(reopened, 'utf8')).toBe(await readFile(original, 'utf8'))
})
