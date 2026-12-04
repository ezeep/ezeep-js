import { E2EPage } from '@stencil/core/testing'
import {
  PRINTERS,
  SELECT,
  chooseFiles,
  click,
  currentStatus,
  getCalls,
  goToPrintOptions,
  jsonBody,
  openPrinting,
  pause,
  pickOption,
  removeFiles,
  selectValue,
  textOf,
  updateBackend,
  waitFor,
  waitForInstance,
  waitForPrintOptions,
} from '../../testing/mock-backend'

/**
 * End-to-end (real headless browser, faked network): what each print setting
 * puts into the `Print` request, and how the print options behave when one of
 * the requests they load from goes wrong.
 */

const OPTIONS = 'ezp-printing >>> ezp-printer-selection'
const STATUS = `${OPTIONS} >>> ezp-status`
/** The text inputs of the options, in order; the page range is always last. */
const INPUT = (position: number | 'last') =>
  `${OPTIONS} >>> #options > ezp-input:${
    position === 'last' ? 'last-of-type' : `nth-of-type(${position})`
  } >>> #input`
/** `ezp-input` reports a change 500 ms after the last keystroke. */
const DEBOUNCE = 600

const printButtonDisabled = (page: E2EPage) =>
  page.$eval(`${OPTIONS} >>> #print`, (el) => (el as HTMLButtonElement).disabled)

async function typeInto(page: E2EPage, selector: string, text: string): Promise<void> {
  const input = await waitFor(page, selector)
  await input.click({ clickCount: 3 })
  await page.keyboard.press('Backspace')
  if (text) await input.type(text)
  await pause(DEBOUNCE)
  await page.waitForChanges()
}

/** Press Print, wait for the result and hand back the properties that were sent. */
async function printedProperties(page: E2EPage): Promise<Record<string, unknown>> {
  await click(page, `${OPTIONS} >>> #print`)
  await waitForInstance(page, 'ezp-status', 'print-success')
  const prints = await getCalls(page, 'Print')
  return jsonBody(prints[prints.length - 1]).properties
}

const openWithLaser = async (options: Parameters<typeof openPrinting>[0] = {}) => {
  const page = await openPrinting({ signedIn: true, printers: [PRINTERS[0]], ...options })
  await goToPrintOptions(page, 'report.pdf')
  return page
}

describe('ezp-printer-selection settings (e2e)', () => {
  afterAll(removeFiles)

  describe('what is sent with the job', () => {
    it('sends the printer’s defaults when nothing is touched, and nothing blank', async () => {
      const page = await openWithLaser()

      const properties = await printedProperties(page)

      expect(properties).toMatchObject({
        color: true,
        // Single-sided: on a printer that can do both, `duplex` only says
        // so, and the mode carries the choice (1 = none).
        duplex: true,
        duplexmode: 1,
        orientation: 1,
        paper: 'A4',
        paperid: 9,
        resolution: '600x600',
        trayname: 'Tray 1',
        copies: 1,
      })
      // Unset options are left out; the API must not get empty strings.
      expect(Object.values(properties)).not.toContain('')
      expect(properties).not.toHaveProperty('PageRanges')
      expect(properties).not.toHaveProperty('paperwidth')
      expect(properties).not.toHaveProperty('paperlength')
    })

    it.each([
      ['None', 1],
      ['flip on long side', 2],
      ['flip on short side', 3],
    ])('double-sided "%s" is sent as duplex mode %s', async (title, duplexmode) => {
      const page = await openWithLaser()
      // Start from another option, so that picking the default is a change too.
      await pickOption(page, SELECT.duplex, title === 'None' ? 'flip on long side' : 'None')

      await pickOption(page, SELECT.duplex, title)

      expect(await printedProperties(page)).toMatchObject({ duplex: true, duplexmode })
    })

    it.each([
      ['Color', true],
      ['Grayscale', false],
    ])('"%s" is sent as color %s', async (title, color) => {
      const page = await openWithLaser()
      await pickOption(page, SELECT.color, title === 'Color' ? 'Grayscale' : 'Color')

      await pickOption(page, SELECT.color, title)

      expect(await printedProperties(page)).toMatchObject({ color })
    })

    it.each([
      ['Portrait', 1],
      ['Landscape', 2],
    ])('orientation "%s" is sent as %s', async (title, orientation) => {
      const page = await openWithLaser()
      await pickOption(page, SELECT.orientation, title === 'Portrait' ? 'Landscape' : 'Portrait')

      await pickOption(page, SELECT.orientation, title)

      expect(await printedProperties(page)).toMatchObject({ orientation })
    })

    it('sends a custom paper size in tenths of a millimetre', async () => {
      const page = await openWithLaser()
      await pickOption(page, SELECT.size, 'Custom')

      await typeInto(page, INPUT(1), '100')
      await typeInto(page, INPUT(2), '150')

      expect(await printedProperties(page)).toMatchObject({
        paper: 'Custom',
        paperid: 256,
        paperwidth: 1000,
        paperlength: 1500,
      })
    })

    it('drops the custom dimensions again when a standard size is chosen', async () => {
      const page = await openWithLaser()
      await pickOption(page, SELECT.size, 'Custom')
      await typeInto(page, INPUT(1), '100')
      await typeInto(page, INPUT(2), '150')

      await pickOption(page, SELECT.size, 'Letter')

      const properties = await printedProperties(page)
      expect(properties).toMatchObject({ paper: 'Letter', paperid: 1 })
      expect(properties).not.toHaveProperty('paperwidth')
      expect(properties).not.toHaveProperty('paperlength')
    })

    it('sends the number of copies typed into the field', async () => {
      const page = await openWithLaser()

      const copies = await waitFor(page, `${OPTIONS} >>> ezp-stepper >>> #input`)
      await copies.click({ clickCount: 3 })
      await copies.type('12')
      await page.keyboard.press('Tab')
      await page.waitForChanges()

      expect(await printedProperties(page)).toMatchObject({ copies: 12 })
    })

    it('sends no tray and no quality for a printer that has neither', async () => {
      const page = await openPrinting({ signedIn: true, printers: [PRINTERS[1]] })
      await goToPrintOptions(page, 'report.pdf')

      const properties = await printedProperties(page)

      expect(properties).toMatchObject({ color: false, paper: 'A4' })
      expect(properties).not.toHaveProperty('trayname')
      expect(properties).not.toHaveProperty('defaultSource')
      expect(Object.values(properties)).not.toContain('')
    })

    it('does not carry one printer’s tray over to a printer without trays', async () => {
      const page = await openPrinting({ signedIn: true })
      await goToPrintOptions(page, 'report.pdf')
      await pickOption(page, SELECT.printer, 'Office Laser')
      await pickOption(page, SELECT.tray, 'Tray 2')

      await pickOption(page, SELECT.printer, 'Lobby Inkjet')

      const prints = async () => (await getCalls(page, 'Print')).map(jsonBody)
      const properties = await printedProperties(page)
      expect((await prints())[0].printerid).toBe('printer-2')
      expect(properties).not.toHaveProperty('trayname')
      expect(properties).not.toHaveProperty('defaultSource')
    })
  })

  describe('page ranges', () => {
    it.each([
      ['3', '3'],
      ['1-3', '1-3'],
      ['1,3,5', '1;3;5'],
      ['1-2,4-5,8', '1-2;4-5;8'],
    ])('"%s" is accepted and sent as "%s"', async (typed, sent) => {
      const page = await openWithLaser()

      await typeInto(page, INPUT('last'), typed)

      expect(await printButtonDisabled(page)).toBe(false)
      expect(await printedProperties(page)).toMatchObject({ PageRanges: sent })
    })

    it.each([['5-2'], ['0-3'], ['1-'], ['1,,2'], ['-4']])(
      '"%s" blocks printing until it is corrected',
      async (typed) => {
        const page = await openWithLaser()

        await typeInto(page, INPUT('last'), typed)
        expect(await printButtonDisabled(page)).toBe(true)

        await typeInto(page, INPUT('last'), '2-5')
        expect(await printButtonDisabled(page)).toBe(false)
      },
    )

    it('an emptied field prints the whole document', async () => {
      const page = await openWithLaser()
      await typeInto(page, INPUT('last'), '1-2')

      await typeInto(page, INPUT('last'), '')

      expect(await printedProperties(page)).not.toHaveProperty('PageRanges')
    })
  })

  describe('loading the options when a request goes wrong', () => {
    it('shows that printers are loading while the answers are on their way', async () => {
      const page = await openPrinting({ signedIn: true, printers: [PRINTERS[0]] })
      await chooseFiles(page, 'report.pdf')
      await updateBackend(page, { delay: 300 })

      await click(page, 'ezp-printing >>> ezp-upload >>> #continue')
      await click(page, 'ezp-printing >>> ezp-auth >>> ezp-dialog >>> #footer ezp-text-button')
      await waitForInstance(page, 'ezp-status', 'loading')

      expect(await textOf(page, `${STATUS} >>> #description`)).toBe('Loading My Printers…')
      // Nothing to press yet: the form only appears with the printers.
      expect(await page.$(`${OPTIONS} >>> #print`)).toBeNull()

      await waitForPrintOptions(page)
      expect(await currentStatus(page)).toBeNull()
      expect(await selectValue(page, SELECT.printer)).toBe('Office Laser')
    })

    it('still prints when the user’s name cannot be loaded', async () => {
      const page = await openWithLaser({ failing: ['UserInfo'] })

      expect(await currentStatus(page)).toBeNull()
      expect(await printedProperties(page)).toMatchObject({ paper: 'A4' })
    })

    it('does not call a file unsupported when the list of file types cannot be loaded', async () => {
      const page = await openPrinting({ signedIn: true, printers: [PRINTERS[0]] })
      await chooseFiles(page, 'report.pdf')
      await click(page, 'ezp-printing >>> ezp-upload >>> #continue')
      // From here on only: the same request is also the sign-in check on load.
      await updateBackend(page, { failing: ['GetConfiguration'] })
      await click(page, 'ezp-printing >>> ezp-auth >>> ezp-dialog >>> #footer ezp-text-button')
      await waitForPrintOptions(page)

      expect(await currentStatus(page)).toBeNull()
      expect(await printedProperties(page)).toMatchObject({ paper: 'A4' })
    })

    it('reports no printers when the printer list answers with a server error', async () => {
      const page = await openPrinting({
        signedIn: true,
        errors: { GetPrinter: { status: 500, body: { code: 500, message: 'Internal error' } } },
      })
      await goToPrintOptions(page, 'report.pdf').catch(() => undefined)
      await waitForInstance(page, 'ezp-status', 'no-printers')

      expect(await textOf(page, `${STATUS} >>> #description`)).toBe('No printers found.')
    })

    it('drops a printer whose capabilities cannot be loaded, and takes it once they can', async () => {
      const page = await openPrinting({ signedIn: true })
      await goToPrintOptions(page, 'report.pdf')

      await updateBackend(page, { failing: ['GetPrinterProperties'] })
      await pickOption(page, SELECT.printer, 'Office Laser')
      await page.waitForFunction(
        (el: any) => el.shadowRoot.querySelector('#print').disabled === true,
        {},
        await waitFor(page, OPTIONS),
      )
      // The dropdown does not go on showing a printer that was not taken.
      expect(await selectValue(page, SELECT.printer)).toBe('Select a printer')
      // No half-configured printer goes out: nothing was sent.
      expect((await getCalls(page, 'Print')).length).toBe(0)

      await updateBackend(page, { failing: [] })
      await pickOption(page, SELECT.printer, 'Office Laser')

      expect(await selectValue(page, SELECT.printer)).toBe('Office Laser')
      expect(await printedProperties(page)).toMatchObject({ paper: 'A4' })
    })

    it('ignores a slow answer for a printer the user has already moved on from', async () => {
      const page = await openPrinting({ signedIn: true })
      await goToPrintOptions(page, 'report.pdf')

      // The laser's capabilities are on their way for a second and a half…
      await updateBackend(page, { delay: 1500 })
      await pickOption(page, SELECT.printer, 'Office Laser')
      // …and the user picks the inkjet meanwhile, which answers at once.
      await updateBackend(page, { delay: 0 })
      await pickOption(page, SELECT.printer, 'Lobby Inkjet')
      await pause(1800)
      await page.waitForChanges()

      expect(await selectValue(page, SELECT.printer)).toBe('Lobby Inkjet')
      const properties = await printedProperties(page)
      const [print] = (await getCalls(page, 'Print')).map(jsonBody)
      expect(print.printerid).toBe('printer-2')
      // Nothing of the laser's: the inkjet has no trays.
      expect(properties).not.toHaveProperty('trayname')
    })

    it('rejects the whole selection when one of several files is not printable', async () => {
      const page = await openPrinting({ signedIn: true, printers: [PRINTERS[0]] })
      await goToPrintOptions(page, 'report.pdf', 'archive.zip').catch(() => undefined)
      await waitForInstance(page, 'ezp-status', 'not-supported')

      expect(await textOf(page, `${STATUS} >>> #description`)).toBe(
        'The selected file type is not supported.',
      )
      expect((await getCalls(page, 'Print')).length).toBe(0)
    })
  })
})
