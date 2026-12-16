# NammaSpace capture SOP

Standard operating procedure for filming an indoor space so that it can be rebuilt as a walkable 3D scene. It is written from what we actually did for the Room scene, the best capture whose phone settings were recorded, from the 4K hallway and bedroom capture, which gave our best score, and from what went wrong in earlier captures. Sections 1 to 10 describe only methods we used. Section 11 covers the Round 3 venue and the updated procedure for connected rooms.

## 1. Scope

- One indoor space, such as a room, a hallway or a bedroom, captured with one phone.
- For connected rooms, record each room separately and add a link video through the doorway (section 11).
- Output of this procedure: a handheld video plus a small set of still photos, both taken by the same person with the same camera settings.

## 2. Equipment and settings

What was used for the Room scene (settings recorded):

| Item | Setting |
|---|---|
| Phone | POCO X6 |
| Mode | Pro (manual) mode, for both video and photos |
| Lens | 0.6x ultra-wide camera. The ultra-wide lens covers more of each wall in a small space |
| Focus | Manual, not automatic |
| Shutter speed | 1/100 s |
| ISO | 800 |
| White balance | 5000 K, fixed |
| Exposure compensation (EV) | 0 |
| Video | 1920 x 1080, 30 frames per second |
| Orientation | Landscape |

Photos used the same Pro mode, the same 0.6x lens, the same orientation and the same aspect ratio as the video, so that the video frames and the photos share one camera model.

Why fixed settings matter: automatic exposure and white balance make the same wall change brightness from frame to frame, which makes matching frames harder and gives the trained splat visible brightness jumps.

Rule: choose the lens once and use it for the whole capture, video and photos together. Do not switch lenses partway through.

## 3. Before filming

- Aim for even lighting, and close curtains if sunlight makes bright patches on the floor or walls. Our Room capture did not have consistent lighting (see section 9).
- Keep people and pets out of the space. Moving things leave ghosts in the splat.
- Wipe the lens.
- Cover mirrors. In the Room we covered the mirror with a towel so that it would not create a ghost reflection.
- Plain white walls and ceilings, glass and glossy floors are hard cases. See section 7.

## 4. The video walk

1. Hold the phone at chest or eye height, in landscape, tilted slightly down.
2. Walk **one continuous lap**, slowly, at about half a metre per second.
3. Turn slowly. Avoid fast pans, and do not stand still.
4. Finish where you started.
5. If you want the ceiling in the same walk, tilt up slowly during the lap, sweep along each wall with overlap, then tilt back down.
6. **Do not walk a second lap at another height or angle.** In our first hallway capture a second lap with the phone raised toward the ceiling made the same wall appear in two places, which gave bent doors and a double window.

The Room video was 8,806 frames (about 4 minutes 53 seconds at 30 frames per second).

## 5. Extra photos for corners and ceiling

A walk shows corners and the top of the walls only briefly. To cover them we took still photos after the video, from the same eye height as the walk:

- Camera at eye level, in landscape, same lens (0.6x) and same Pro settings as the video.
- Tilt **up** for ceiling views, tilt **down** when standing at a corner.
- Go to every corner and take **three to four photos** per corner, a small step apart.
- Each photo should show things the video also shows, so that it can be matched to the video frames.

For the Room we used 26 photos. All 26 were registered by COLMAP. For the 4K hallway and bedroom we used 79 photos, and all 79 were registered.

The photos go in `workspace/photos/`. The pipeline adds them to the frame set automatically. Empty that folder after each run, or the next scene will pick them up.

## 6. Checks before and after processing

The pipeline performs these checks and stops if one fails:

- **Colour check.** The extracted frames must have real colour. This exists because a bug once produced grey frames.
- **Sharpest-frame selection.** The video is cut into 0.5 s windows and the sharpest frame of each window is kept. A window with no frame above the sharpness threshold is reported. For the Room, 587 frames were picked and no window was left out.
- **Alignment check.** Extracted frames must match the frames that were scored.
- **Camera model health check.** The best COLMAP model must place almost every frame. Room: 613 of 613 frames placed (587 video frames and 26 photos), 135,780 points.

Visual checks you can do yourself:

- Open the sparse reconstruction and confirm the camera path is one clean loop and the walls are single, not doubled.
- Walk the result in the viewer and look for bent doors, doubled windows and floating blobs.

## 7. Known failure cases

| Problem | What it looked like | Cause | What to do |
|---|---|---|---|
| Second lap at another angle | Doubled walls, bent doors | Same wall placed twice | One lap, one height |
| Plain white ceiling not filmed | Black ceiling in the Early Bedroom | Too few features for COLMAP, and not captured | Tilt up slowly during the walk and add ceiling photos |
| Glossy floor, wardrobes, mirrors | Ghost copies below the floor | The splat copies a reflection as a second object | Cover mirrors, as we did with a towel in the Room; the pipeline also removes ghosts under the floor |
| Fast or broken walk | Fewer frames placed | COLMAP loses the path | Slow, continuous walk |
| Ceilings and corners seen briefly | Rough or dark areas | Barely covered | Extra photos as in section 5 |

## 8. What this procedure produced

| Scene | Frames | Held-out PSNR | SSIM | LPIPS |
|---|---:|---:|---:|---:|
| Hallway and Bedroom, 4K | 937 | 29.12 dB | 0.912 | 0.144 |
| Room (this SOP) | 613 | 27.14 dB | 0.913 | 0.191 |
| Hallway and Bedroom v2 | 868 | 26.46 dB | 0.874 | 0.244 |

The Room is a different scene from the hallway, so these scores show progress in the method, not a controlled comparison. The 4K scene films the same space as v2, but it also changed the resolution, the walk, the photos (79, where v2 used video frames only) and the training setup (half-size images on a free T4, where v2 trained at full size on a GPU PC), so its gain cannot be credited to any one of them. We have not run an experiment that isolates the effect of the extra photos.

## 9. Not recorded and not yet tested

- **Lighting:** not controlled and not consistent across the Room capture, and not measured.
- **Frame rate and resolution:** the Room used 1080p at 30 fps. The 4K hallway and bedroom capture (14 Nov) is 3840 x 2160 at about 14.9 fps, 7 min 43 s, and gave our best score (29.12 dB). Its phone settings were not written down, so the table in section 2 still comes from the Room. STEP 1 picks frames at 1920 x 1080 from either.
- **Capture time:** roughly 8 to 10 minutes for the video and the photos together, estimated and not timed.

## 10. Round 1 submission

What the Techfest portal asks for: a Google Drive folder link, shared as "Anyone with the link can view", containing the items below.

| Required item | What we provide |
|---|---|
| Technical abstract PDF, at most 5 pages: system architecture, pipeline design, SOP construction details and technical approach | written from the technical report and this SOP, 4 pages: `submission/round1/abstract/Namma space abstract.pdf` |
| Proof of concept and web viewer link: a document with a working free-roaming link | a short document containing https://namma-space-documentation.pages.dev/ and https://namma-space.pages.dev/room/ |
| Demonstration video, 3 to 5 minutes: project scope, capture process and the 3D web walkthrough | narrated demo video, 4 minutes 55 seconds, also embedded on the project page |
| Code repository: a link or folder with setup instructions to rebuild the model, and sample data in a test directory | the Namma-Space repository, its README and run guide, and `tests/data/sample_scene.zip`; the repository must be viewable by the judges |

Evaluation criteria: SOP and pipeline soundness, visual quality and model fidelity, web viewer performance, and documentation and video clarity.

## 11. Connected rooms after Round 3

At IIT Bombay we captured four 4K videos at 30 fps (45.5 minutes) and 338 photos. One combined model compressed the hall and another overlapped the lobby. We separated the rooms and joined them at the door. See the [multi-room guide](multi-room-guide.md) for the commands and manual steps.

1. Record one slow loop per room at a steady height. Cover the aisles, corners and open floor. Keep the original clips separate.
2. Record a short walk through each doorway, including the approach and exit. Repeat in reverse when possible. Photograph signs and door frames up close.
3. Check sharpness before leaving. Refilm blurred or missing connections.
4. Plot the camera paths from above before training. Reject overlapping rooms, implausible proportions or missing aisles. Verify against a measured distance where available.
5. Train each room separately and set the paired doorway locations. Test routes from each entrance and walk the connection both ways.

### Earlier planning checklist

The original single-take assumption failed for this venue. Apply the following checks within each room.
**Before filming**

1. Same phone, same Pro settings and same lens as section 2 for the whole venue. Lights on and fixed, no people, mirrors covered (section 3).
2. Plan the route on paper: start room, doorways, stairs, end room, and back to the start.
3. **Test one room first.** Film it (3 to 5 minutes), run STEP 1 on the laptop and check that almost every frame is placed. Only then film the whole venue.

**The walk**

1. Start where a doorway, furniture and some floor are visible together.
2. Main pass at one height, phone at eye level (about 1.45 m), landscape, tilted slightly down, slow (about half a metre per second).
3. In each room: loop the walls, then **walk every part of open floor, including the ends and corners**. The walkable map is built from where the camera went and what it saw well; at the research park, floor that was only seen from far away came out as "not walkable".
4. Once per room, a **short slanted pass over the floor** (phone tilted down about 45 degrees, at most a tenth of the time in that room). Plain and shiny floors came out thin at the research park.
5. Once per room, stand near the middle and turn slowly through a full circle with the **wall-ceiling line** in the upper half of the frame, then tilt back to eye level. This is a short pass, not a second lap at another height (section 4, rule 6).
6. **Doorways:** stop for 2 to 3 seconds, look slowly from one room into the next, then walk through. If possible, come back through the same doorway once facing the other way.
7. **Stairs:** walk them slowly, keeping steps, railing and a wall in view, never a plain wall alone. Film them once going up and once coming down.
8. **Finish where you started**, facing the same way. This closes the loop and corrects drift over the whole walk.
9. Keep the whole video to about 5 to 6 minutes. STEP 1 on the laptop took about 2 h 50 min for an 11-minute video, so a longer video costs hours on the day.

**After the walk**

1. Corner and ceiling photos in every room, as in section 5.
2. Measure one clear distance with a tape (a door height) and write it down, to check the scale.
3. Play the video back at each doorway and corner: edges must not be smeared or doubled. Re-film while still at the venue if they are.
4. Write one line per video and photo set in `capture_log.csv`: file name, rooms and floors covered, start and end time, lighting, notes.
5. Copy the original files to the laptop by cable. Messaging apps recompress video.
