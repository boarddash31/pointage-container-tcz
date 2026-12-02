import 'terminal_zone.g.dart';

({String date, String time}) terminalTime(DateTime instant) {
  final epoch = instant.millisecondsSinceEpoch;
  if (epoch < TerminalZone.validFrom || epoch >= TerminalZone.validUntil) {
    throw RangeError('Date hors du calendrier du terminal (1970–2100).');
  }
  var low = 0, high = TerminalZone.transitions.length;
  while (low + 1 < high) {
    final mid = (low + high) ~/ 2;
    if (TerminalZone.transitions[mid][0] <= epoch) {
      low = mid;
    } else {
      high = mid;
    }
  }
  final wall = instant.toUtc().add(
    Duration(seconds: TerminalZone.transitions[low][1]),
  );
  String two(int n) => n.toString().padLeft(2, '0');
  return (
    date: '${wall.year}-${two(wall.month)}-${two(wall.day)}',
    time: '${two(wall.hour)}:${two(wall.minute)}:${two(wall.second)}',
  );
}
