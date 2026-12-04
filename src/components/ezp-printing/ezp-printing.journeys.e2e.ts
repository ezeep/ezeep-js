import { E2EPage } from '@stencil/core/testing'
import de from '../../data/locales/de.json'
import en from '../../data/locales/en.json'
import {
  BLOB_HOST,
  PRINTERS,
  SELECT,
  chooseFiles,
  click,
  createFileOfSize,
  createFiles,
  fileNames,
  getCalls,
  goToPrintOptions,
  jsonBody,
  openPrinting,
  pickOption,
  removeFiles,
  selectValue,
  textOf,
  waitFor,
  waitForInstance,
  waitForPrintOptions,
} from '../../testing/mock-backend'

/**
 * End-to-end (real headless browser, faked network): whole journeys that the
 * per-component suites do not walk — in German, with a large file, and with
 * two components on one page.
 */

const UPLOAD = 'ezp-printing >>> ezp-upload'
const AUTH = 'ezp-printing >>> ezp-auth'
const OPTIONS = 'ezp-printing >>> ezp-printer-selection'
const STATUS = `${OPTIONS} >>> ezp-status`

describe('ezp-printing journeys (e2e)', () => {
  afterAll(removeFiles)

  describe('in German', () => {
    /** Flatten a locale file to its texts. */
    const texts = (node: unknown): string[] =>
      typeof node === 'string' ? [node] : Object.values(node as object).flatMap(texts)
    /** English texts that read differently in German: seeing one is a leak. */
    const german = new Set(texts(de))
    const englishOnly = texts(en).filter((text) => !german.has(text) && !text.includes('{{'))

    /** Every label and button name currently rendered inside the component. */
    const visibleTexts = (page: E2EPage): Promise<string[]> =>
      page.evaluate(() => {
        const found: string[] = []
        const walk = (root: ParentNode) => {
          root.querySelectorAll('*').forEach((el: any) => {
            if (el.tagName === 'EZP-LABEL' && el.text) found.push(String(el.text))
            const name = el.getAttribute('aria-label')
            if (name) found.push(name)
            if (el.shadowRoot) walk(el.shadowRoot)
          })
        }
        walk(document.querySelector('ezp-printing')!.shadowRoot!)
        return found
      })
    const englishLeaks = async (page: E2EPage) =>
      (await visibleTexts(page)).filter((text) => englishOnly.includes(text))

    const openGerman = (options: Parameters<typeof openPrinting>[0] = {}) =>
      openPrinting({ printers: [PRINTERS[0]], ...options, attrs: { language: 'de' } })

    it('walks from upload to a finished print without an English word', async () => {
      const page = await openGerman({ signedIn: true })

      // Upload card.
      expect(await textOf(page, `${UPLOAD} >>> #choose >>> #label`)).toBe(de.upload.choose_files)
      expect(await englishLeaks(page)).toEqual([])
      await chooseFiles(page, 'bericht.pdf', 'rechnung.docx')
      expect(await textOf(page, `${UPLOAD} >>> #continue >>> #label`)).toBe(de.upload.continue)
      expect(await englishLeaks(page)).toEqual([])

      // Sign-in dialog.
      await click(page, `${UPLOAD} >>> #continue`)
      await waitFor(page, `${AUTH} >>> ezp-dialog`)
      expect(await englishLeaks(page)).toEqual([])
      await click(page, `${AUTH} >>> ezp-dialog >>> #footer ezp-text-button`)
      await waitForPrintOptions(page)

      // Print options, with their plural.
      expect(await textOf(page, `${OPTIONS} >>> #files-badge`)).toBe('2 Dateien')
      expect(await selectValue(page, SELECT.duplex)).toBe(de.printer_selection.duplex_none)
      expect(await textOf(page, `${OPTIONS} >>> #cancel >>> #label`)).toBe(de.button_actions.cancel)
      expect(await englishLeaks(page)).toEqual([])
      // The copies buttons have no text on them; their names are built from
      // the field's label, which the leak check above cannot match.
      expect(
        await page.$$eval(`${OPTIONS} >>> ezp-stepper >>> button`, (buttons) =>
          buttons.map((button) => button.getAttribute('aria-label')),
        ),
      ).toEqual(['Kopien verringern', 'Kopien erhöhen'])

      // A choice made in German is still the right setting on the wire.
      await pickOption(page, SELECT.duplex, de.printer_selection.duplex_long)
      await pickOption(page, SELECT.color, de.printer_selection.color_grayscale)
      await pickOption(page, SELECT.orientation, de.printer_selection.orientation_landscape)

      await click(page, `${OPTIONS} >>> #print`)
      await waitForInstance(page, 'ezp-status', 'print-success')
      expect(await textOf(page, `${STATUS} >>> #description`)).toBe(
        `${de.printer_selection.print_success} (2 Dateien)`,
      )
      expect(await textOf(page, `${STATUS} >>> #subtext`)).toBe(
        de.printer_selection.print_success_sub,
      )
      expect(await englishLeaks(page)).toEqual([])

      const [print] = await getCalls(page, 'Print')
      expect(jsonBody(print).properties).toMatchObject({
        duplexmode: 2,
        color: false,
        orientation: 2,
      })
    })

    it('shows a single file in the singular', async () => {
      const page = await openGerman({ signedIn: true })
      await goToPrintOptions(page, 'bericht.pdf')

      expect(await textOf(page, `${OPTIONS} >>> #files-badge`)).toBe('1 Datei')
    })

    it('reports a failed print, and its actions, in German', async () => {
      const page = await openGerman({ signedIn: true, printResponses: [{ body: { code: 804 } }] })
      await goToPrintOptions(page, 'bericht.pdf')

      await click(page, `${OPTIONS} >>> #print`)
      await waitForInstance(page, 'ezp-status', 'print-failed')

      expect(await textOf(page, `${STATUS} >>> #description`)).toBe(
        de.printer_selection.print_failed,
      )
      const actions = await page.$$eval(`${STATUS} >>> ezp-text-button`, (buttons) =>
        buttons.map((el: any) => el.label as string),
      )
      expect(actions).toEqual([de.button_actions.close, de.button_actions.retry])
      expect(await englishLeaks(page)).toEqual([])
    })

    it('shows the user menu in German', async () => {
      const page = await openGerman({ signedIn: true })
      await goToPrintOptions(page, 'bericht.pdf')

      await click(page, `${OPTIONS} >>> #toggle-menu`)
      await page.waitForChanges()

      const menu = await visibleTexts(page)
      expect(menu).toContain(de.user_menu.logout)
      expect(menu).toContain(`${de.user_menu.theme}:`)
      expect(await englishLeaks(page)).toEqual([])
    })
  })

  describe('with a large file', () => {
    const NINE_MB = 9 * 1024 * 1024

    it('uploads all of it in one request and prints it', async () => {
      const page = await openPrinting({ signedIn: true, printers: [PRINTERS[0]] })
      const input = await waitFor(page, `${UPLOAD} >>> #input`)
      await (input as any).uploadFile(createFileOfSize('scan.pdf', NINE_MB))
      await waitFor(page, `${UPLOAD} >>> #continue`)
      await page.waitForFunction(
        (el: Element) => el.shadowRoot!.querySelectorAll('#file-list .file').length === 1,
        {},
        await waitFor(page, UPLOAD),
      )
      // The size is shown in megabytes on the upload card.
      expect(await textOf(page, `${UPLOAD} >>> .file-size`)).toBe('9.0 MB')

      await click(page, `${UPLOAD} >>> #continue`)
      await click(page, `${AUTH} >>> ezp-dialog >>> #footer ezp-text-button`)
      await waitForPrintOptions(page)
      await click(page, `${OPTIONS} >>> #print`)
      await waitForInstance(page, 'ezp-status', 'print-success')

      const uploads = await getCalls(page, 'BlobUpload')
      expect(uploads.length).toBe(1)
      expect(uploads[0].method).toBe('PUT')
      expect(uploads[0].host).toBe(BLOB_HOST)
      expect(uploads[0].body).toBe(`[binary ${NINE_MB}]`)
      expect(uploads[0].headers['x-ms-blob-type']).toBe('BlockBlob')
      expect(uploads[0].headers.authorization).toBeUndefined()
      expect(jsonBody((await getCalls(page, 'Print'))[0]).alias).toBe('scan.pdf')
    })
  })

  describe('two components on one page', () => {
    const FIRST = 'ezp-printing:nth-of-type(1)'
    const SECOND = 'ezp-printing:nth-of-type(2)'

    /** The usual page, plus a second component with the same attributes. */
    async function openTwo(options: Parameters<typeof openPrinting>[0] = {}): Promise<E2EPage> {
      const page = await openPrinting({ signedIn: true, printers: [PRINTERS[0]], ...options })
      await page.evaluate(() => {
        const first = document.querySelector('ezp-printing')!
        const second = document.createElement('ezp-printing')
        Array.from(first.attributes)
          .filter((attr) => attr.name !== 'class')
          .forEach((attr) => second.setAttribute(attr.name, attr.value))
        first.after(second)
      })
      await waitFor(page, `${SECOND} >>> ezp-upload >>> #input`)
      await page.waitForChanges()
      return page
    }

    async function choose(page: E2EPage, host: string, ...names: string[]): Promise<void> {
      const input = await waitFor(page, `${host} >>> ezp-upload >>> #input`)
      await (input as any).uploadFile(...createFiles(...names))
      await page.waitForFunction(
        (el: Element, expected: number) =>
          el.shadowRoot!.querySelectorAll('#file-list .file').length === expected,
        {},
        await waitFor(page, `${host} >>> ezp-upload`),
        names.length,
      )
      await page.waitForChanges()
    }

    const names = (page: E2EPage, host: string) =>
      fileNames(page, `${host} >>> ezp-upload >>> #file-list`)

    it('keeps each component’s files to itself', async () => {
      const page = await openTwo()

      await choose(page, FIRST, 'first.pdf')
      await choose(page, SECOND, 'second.pdf', 'third.pdf')

      expect(await names(page, FIRST)).toEqual(['first.pdf'])
      expect(await names(page, SECOND)).toEqual(['second.pdf', 'third.pdf'])
    })

    it('shares one session: neither asks the user to sign in', async () => {
      const page = await openTwo()

      const signedIn = await page.$$eval('ezp-printing', (elements) =>
        Promise.all(elements.map((el: any) => el.checkAuth() as Promise<boolean>)),
      )

      expect(signedIn).toEqual([true, true])
    })

    it('opens the print options of the component that was used, and prints its file', async () => {
      const page = await openTwo()
      await choose(page, FIRST, 'first.pdf')
      await choose(page, SECOND, 'second.pdf')

      await click(page, `${SECOND} >>> ezp-upload >>> #continue`)
      await click(page, `${SECOND} >>> ezp-auth >>> ezp-dialog >>> #footer ezp-text-button`)
      await waitFor(page, `${SECOND} >>> ezp-printer-selection >>> #print`)
      expect(await page.$(`${FIRST} >>> ezp-printer-selection`)).toBeNull()

      await click(page, `${SECOND} >>> ezp-printer-selection >>> #print`)
      await page.waitForFunction(
        (el: Element) =>
          (
            el
              .shadowRoot!.querySelector('ezp-printer-selection')
              ?.shadowRoot?.querySelector('ezp-status') as any
          )?.instance === 'print-success',
        {},
        await waitFor(page, SECOND),
      )

      const prints = (await getCalls(page, 'Print')).map(jsonBody)
      expect(prints.map((print) => print.alias)).toEqual(['second.pdf'])
    })

    it('clearing the files of one leaves the other’s alone', async () => {
      const page = await openTwo()
      await choose(page, FIRST, 'first.pdf')
      await choose(page, SECOND, 'second.pdf')

      await click(page, `${FIRST} >>> ezp-upload >>> #clear`)
      await page.waitForChanges()

      expect(await names(page, FIRST)).toEqual([])
      expect(await names(page, SECOND)).toEqual(['second.pdf'])
    })

    it('a reset sent by the host page, naming no component, still clears them all', async () => {
      const page = await openTwo()
      await choose(page, FIRST, 'first.pdf')
      await choose(page, SECOND, 'second.pdf')

      await page.evaluate(() => {
        document.dispatchEvent(new CustomEvent('printCancel', { bubbles: true, detail: {} }))
      })
      await page.waitForChanges()

      expect(await names(page, FIRST)).toEqual([])
      expect(await names(page, SECOND)).toEqual([])
    })

    it('a reset from the host page that fills in a source of its own clears them all too', async () => {
      const page = await openTwo()
      await choose(page, FIRST, 'first.pdf')
      await choose(page, SECOND, 'second.pdf')

      await page.evaluate(() => {
        document.dispatchEvent(new CustomEvent('printCancel', { detail: { source: 'toolbar' } }))
      })
      await page.waitForChanges()

      expect(await names(page, FIRST)).toEqual([])
      expect(await names(page, SECOND)).toEqual([])
    })

    it('cancelling sign-in in one leaves the other’s files alone', async () => {
      const page = await openTwo({ signedIn: false })
      await choose(page, FIRST, 'first.pdf')
      await choose(page, SECOND, 'second.pdf')

      await click(page, `${FIRST} >>> ezp-upload >>> #continue`)
      await click(page, `${FIRST} >>> ezp-auth >>> ezp-dialog >>> #header ezp-icon-button`)
      await page.waitForChanges()

      expect(await names(page, SECOND)).toEqual(['second.pdf'])
    })
  })
})
