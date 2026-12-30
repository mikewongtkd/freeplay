<section class="playback-toolbar" aria-label="Playback and navigation controls">
  <div class="toolbar-group seek-group btn-group" role="group" aria-label="Seek backward">
    <button class="btn btn-control" data-action="seek" data-seconds="-5"><i class="fa-solid fa-backward-fast"></i> −5s</button>
    <button class="btn btn-control" data-action="seek" data-seconds="-2">−2s</button>
    <button class="btn btn-control" data-action="seek" data-seconds="-1">−1s</button>
  </div>
  <div class="toolbar-group btn-group" role="group" aria-label="Frame and play controls">
    <button class="btn btn-control" data-action="step-frame" data-direction="-1" title="Previous frame"><i class="fa-solid fa-backward-step"></i> Frame<br><kbd><i class="fa-solid fa-arrow-left"></i></kbd></button>
    <button id="playPauseButton" class="btn btn-primary btn-control primary-control" data-action="play-pause"><i id="playPauseIcon" class="fa-solid fa-play"></i><span id="playPauseLabel">Play</span><br><kbd>Space</kbd></button>
    <button class="btn btn-control" data-action="step-frame" data-direction="1" title="Next frame">Frame <i class="fa-solid fa-forward-step"></i><br><kbd><i class="fa-solid fa-arrow-right"></i></kbd></button>
  </div>
  <div class="toolbar-group review-nav-group btn-group" role="group" aria-label="Review navigation">
    <button class="btn btn-control" data-action="jump-aur" title="Go to Action Under Review"><i class="fa-solid fa-crosshairs"></i> Back to Action<br><kbd>B</kbd></button>
    <button class="btn btn-aur btn-control" data-action="mark-aur"><i class="fa-solid fa-thumbtack"></i> Mark Action<br><kbd>A</kbd></button>
    <button id="pauseTimelineButton" class="btn btn-control" data-action="pause-timeline" aria-pressed="false"><i class="fa-solid fa-pause"></i> Pause Timeline<br><kbd>P</kbd></button>
    <button class="btn btn-live btn-control" data-action="go-live"><i class="fa-solid fa-tower-broadcast"></i> Go Live<br><kbd>L</kbd></button>
  </div>
  <button id="scoreOverlayButton" type="button" class="btn btn-control" data-action="score-overlay" aria-pressed="false" disabled>Score Overlay<br><kbd>O</kbd></button>
  <div id="scvTools" class="toolbar-group scv-tools d-none btn-group" role="group" aria-label="Single camera fit and zoom">
    <button class="btn btn-control" data-action="fit"><i class="fa-solid fa-expand"></i> Fit</button>
    <button class="btn btn-control" data-action="zoom" data-delta="0.25"><i class="fa-solid fa-magnifying-glass-plus"></i></button>
    <button class="btn btn-control" data-action="zoom" data-delta="-0.25"><i class="fa-solid fa-magnifying-glass-minus"></i></button>
    <button class="btn btn-control" data-action="pan" data-x="-10" data-y="0" title="Pan left"><i class="fa-solid fa-arrow-left"></i></button>
    <button class="btn btn-control" data-action="pan" data-x="10" data-y="0" title="Pan right"><i class="fa-solid fa-arrow-right"></i></button>
    <button class="btn btn-control" data-action="pan" data-x="0" data-y="-10" title="Pan up"><i class="fa-solid fa-arrow-up"></i></button>
    <button class="btn btn-control" data-action="pan" data-x="0" data-y="10" title="Pan down"><i class="fa-solid fa-arrow-down"></i></button>
    <button class="btn btn-control" data-action="fullscreen" title="Full screen"><i class="fa-solid fa-expand"></i><br><kbd>F</kbd></button>
  </div>
  <div class="toolbar-group btn-group" role="group" aria-label="Match and round controls">
    <button class="btn btn-control" id="startRoundButton" data-action="start-match-round"><i class="fa-solid fa-flag-checkered"></i> Start Round</button>
    <button id="stopRoundButton" class="btn btn-danger btn-control d-none" data-action="stop-round"><i class="fa-solid fa-stop"></i> Stop Round</button>
  </div>
  <div class="playback-readout"><span id="playbackState">LIVE</span><strong id="cursorReadout">--:--:--.---</strong></div>
</section>
