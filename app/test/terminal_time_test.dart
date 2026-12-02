import 'package:flutter_test/flutter_test.dart';
import 'package:pointage_container/utils/terminal_time.dart';

void main() {
  test('terminal uses Morocco time independently of the device zone', () {
    expect(terminalTime(DateTime.parse('2026-11-24T08:00:00Z')), (
      date: '2026-11-24',
      time: '09:00:00',
    ));
    expect(terminalTime(DateTime.parse('2026-11-24T17:00:00+09:00')), (
      date: '2026-11-24',
      time: '09:00:00',
    ));
    expect(terminalTime(DateTime.parse('2026-11-24T23:12:30Z')), (
      date: '2026-11-25',
      time: '00:12:30',
    ));
  });
  test(
    'Ramadan and historical offsets are retained rather than assuming UTC+1',
    () {
      expect(
        terminalTime(DateTime.parse('2026-03-01T08:00:00Z')).time,
        '08:00:00',
      );
      expect(
        terminalTime(DateTime.parse('2026-04-01T08:00:00Z')).time,
        '09:00:00',
      );
      expect(
        terminalTime(DateTime.parse('2017-11-24T08:00:00Z')).time,
        '08:00:00',
      );
    },
  );
  test(
    'dates beyond the shared calendar fail instead of guessing a local time',
    () {
      expect(() => terminalTime(DateTime.utc(1969)), throwsRangeError);
      expect(() => terminalTime(DateTime.utc(2101)), throwsRangeError);
    },
  );
}
