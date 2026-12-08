export function feedback(error: string): { title: string; help: string } {
  if (/switched tracks/i.test(error))
    return {
      title: 'Track Changed',
      help: 'EarLoop is syncing with Music. The previous phrase is in Practice History.',
    };
  if (/1743|automation permission|not authorized|not authorised/i.test(error))
    return {
      title: 'Music Access Required',
      help: 'Allow EarLoop to control Music in System Settings → Privacy & Security → Automation.',
    };
  if (/Open Music|not running|2700.*running/i.test(error))
    return {
      title: 'Music Is Unavailable',
      help: 'Open Apple Music, play a track, and try again.',
    };
  if (/MIDI|keyboard|device/i.test(error))
    return {
      title: 'MIDI Input Unavailable',
      help: 'Check the keyboard and select an input under More Options → Keyboard & Sound.',
    };
  if (/phrase range|track duration|track information/i.test(error))
    return {
      title: 'Invalid Phrase Range',
      help: 'Set the start and end within the track duration. The end must be after the start.',
    };
  if (/seek|timed out|stalled|playback.*(?:stopped|canceled)/i.test(error))
    return {
      title: 'Playback Interrupted',
      help: 'Check that the track plays in Music. Then try Play Phrase again.',
    };
  return {
    title: 'Could Not Complete the Action',
    help: 'Check the current track in Music or open Technical Details.',
  };
}
