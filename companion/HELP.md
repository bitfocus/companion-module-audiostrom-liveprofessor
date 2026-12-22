# Help for the LiveProfessor module

This module is designed to be used with the Companion controller-type in LiveProfessor
(Version >= 2023.0.8)
It is recommended to use the available presets to take full advantage of the integration

## Using four knobs across pages

Set Rotary endpoints in the connection settings to any whole number from 4 to 128 (new connections default to 4; older connections without a saved count migrate to 128 to retain high IDs). Saving a lower count disables higher rotary actions and labels without deleting page placements. Raise the count to enable them again.

Turns are ignored until LiveProfessor sends a normalized position for that endpoint after connection, host change or re-enabling it. A dash means no display value has arrived. If turns do nothing, check the OSC feedback port and confirm that LiveProfessor sends `/Companion/RotaryN` for the mapping.

For eight assignments, set the count to at least 8. In Companion presets, open Rotaries. Place Rotary 1 through 4 on one page and Rotary 5 through 8 on another. Place the matching Rotary Label presets above the knobs. Use any of the 128 IDs in any order; reuse an ID to control the same parameter. Assign plugin parameters in LiveProfessor. Hold while turning for fine control. Pages are not created automatically.

## Supported commands

- Generic Application Command (Like keyboard shortcuts)
- Cue List Control
- Global Snapshot Control
- Recall View Sets
- Generic Controller Buttons 1 - 24 Can be mapped inside LiveProfessor
- Rotary controls 1-128 (Can be mapped to plugins inside LiveProfessor)
- (Also available labels for the rotaries to put above the rotaries)
- Tempo Tap, with feedback
- Quick Assign,with feedback

## List of Application Commands

Updated list of osc commands can be found [here](https://intercom.help/audiostrom/en/articles/8319137-list-of-osc-commands)
