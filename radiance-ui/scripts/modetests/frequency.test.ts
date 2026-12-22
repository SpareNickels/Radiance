// What typing a frequency into the Tuner means.
import { parseFrequency, formatIn } from '../../src/lib/bands.ts'

let bad = 0
const check = (name: string, ok: boolean) => { if (!ok) { bad++; console.log('FAIL', name) } }

check('a plain number is in the unit shown', parseFrequency('99.5', 'MHz') === 99_500_000)
check('the same digits in kHz', parseFrequency('7200', 'kHz') === 7_200_000)
check('plain Hz', parseFrequency('99500000', 'Hz') === 99_500_000)
check('a suffix wins over the unit', parseFrequency('7200k', 'MHz') === 7_200_000 && parseFrequency('99.5 MHz', 'Hz') === 99_500_000)
check('digit groups are ignored', parseFrequency('99,500,000', 'Hz') === 99_500_000 && parseFrequency('14 074', 'kHz') === 14_074_000)
check('nonsense is refused', ['', 'abc', '99,5', '1.2.3', '0', '-5'].every(t => parseFrequency(t, 'MHz') === null))
check('shown with places to step by', formatIn(99_500_000, 'MHz') === '99.5000' && formatIn(99_500_000, 'kHz') === '99500.0' && formatIn(99_500_000, 'Hz') === '99500000')

if (bad) process.exit(1)
