import { expect } from '@playwright/test'
import { test } from './fixtures'

for (const kind of ['photo', 'project'] as const) {
  test(`starting a merchant draft supersedes a pending ${kind} load`, async ({ page, editorUrl }) => {
    await page.goto(editorUrl)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('Project').click()
    const download = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: 'Save project', exact: true }).click()
    const project = await (await download).path()

    // Pause just the file read so the user can start a draft before it resolves.
    await page.evaluate((kind) => {
      const gate = new Promise<void>((resolve) => {
        window.addEventListener('release-read', () => resolve(), { once: true })
      })
      if (kind === 'photo') {
        const read = FileReader.prototype.readAsDataURL
        FileReader.prototype.readAsDataURL = function (file) {
          void gate.then(() => read.call(this, file))
        }
      } else {
        const read = File.prototype.text
        File.prototype.text = async function () {
          await gate
          return read.call(this)
        }
      }
    }, kind)
    if (kind === 'photo')
      await page.getByLabel('Reference photo', { exact: true }).setInputFiles('tests/fixtures/blank.png')
    else await page.getByLabel('Project file', { exact: true }).setInputFiles(project)

    const merchant = page.getByText('Merchant', { exact: true })
    await merchant.click()
    await button('Start from this design').click()
    const id = page.getByLabel('Variant ID', { exact: true })
    await id.fill('new-draft')
    if (kind === 'photo') await page.getByText('Template', { exact: true }).click()
    await page.evaluate(() => window.dispatchEvent(new Event('release-read')))
    await expect(
      page.getByText(`The design changed while opening this ${kind}.`, { exact: false }),
    ).toBeVisible()
    if (kind === 'photo') await merchant.click()
    await expect(id).toHaveValue('new-draft')
    await expect(button('Undo')).toBeDisabled()
    await expect(button('Redo')).toBeDisabled()
  })
}
