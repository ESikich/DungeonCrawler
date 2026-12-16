# Bugfixes and small tasks

Add one row per item. For a bug, include how to reproduce it and what should happen. For a small task, describe the desired result.

Codex and Claude each claim an open row by adding their name and setting its status to **In progress** before editing code. If two tasks touch the same code, coordinate that edit before starting. When the change is verified, mark the row **Done** and record the check in Notes.

| Bug or task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Make grass sprite tiles and fern tiles eligible for fireflies | Codex | Done | Verified that both sprites can host fireflies within four tiles of water and that bare grass is excluded. |
| Ensure a route to Mara when entering a furnished cottage | Codex | Done | Mara now takes the closest reachable spot that keeps passages open. Walked from the landing and opened her dialogue in 1,000 generated layouts, each within three movement inputs. The reported layout was unavailable. |
| Check when the GIF last changed and investigate a possible glitch near the end | Codex | Done | At the time of the investigation, the latest change to the title-screen fishing GIF, WebM and playback code was December 10 in `1f06bde`. The December 14 edit in `cfd7d82` removed title text. Both files showed a larger frame change around 25.8 seconds into the 26-second loop. |
| Find the frame where the fishing pole snaps out of place | Codex | Done | The fallback PNG showed source frame 130, mid-cast. The final and opening frames both show the pole lowered. A simulated playback delay at the loop boundary made Edge draw the PNG between two video frames. Rebuilt it from the opening frame and verified a pixel-exact match. Three uninterrupted Edge loops did not trigger the fallback. |
| Choose whether to rest or light the fire between a seat and the fireplace | Codex | Done | Enter or handheld A offers both actions when the hearth is unlit and the player carries a tinderbox. Tested rest, light, cancel, and the single-action cases. |
| Move the first dragon's tinderbox hint to the next conversation with Mara | Codex | Done | Verified the first victory shows no tinderbox message and Mara gives the hint once while the second dragon reward is pending, including on a first meeting. |
| Add nighttime shore ambience, a campfire three tiles away, and a splash at the title animation's bite | Codex | Done | Verified four ambience loops in Edge and one hook splash per video loop at the 12.35-second rod jerk. Starting the game switched to its live mix. |
| Confirm before spending a talent point | Codex | Done | Verified that cancel and held Enter preserve the point, and confirming learns the selected talent. Checked mouse, keyboard and handheld controls in Edge. |
| Distinguish timed battle messages and pause the last message before a player choice | Codex | Done | Verified that earlier lines advance automatically and the last line waits for input. Continuing opens the command menu without taking an action. |
| Let Mara light the fireplace for 4 oz of food once per 24 hours and explain when she cannot spare wood | Codex | Done | Verified mixed raw and cooked fillets, a whole meal, insufficient food, an already-lit hearth, and a saved trade. Mara refused at 23h 59m and lit the hearth again at 24h. |
| Add kelp to deeper overworld ocean water and fade it with depth | Codex | Done | Checked 84 generated maps and restored an older coastal save. Kelp grew only in the two deeper ocean bands. In Edge, the same frond grew fainter at seven depths from 4 to 15. |
