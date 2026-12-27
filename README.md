# FreePlay

**Multi-Camera Instant Video Replay for Taekwondo Competition**

*FreePlay is a purpose-built instant video replay platform designed to make multi-angle video review practical, fast, and scalable at Taekwondo tournaments.*

![FreePlay deployed in a ring](images/summary.png)

# **The Opportunity**

Video review can improve confidence in difficult officiating decisions, but conventional replay systems can be expensive, complex to deploy, or poorly matched to the realities of a multi-ring martial arts tournament. FreePlay is being developed around that environment from the beginning: many competition rings, rapid matches, multiple camera angles, local operation, and officials who need to find and review the relevant action quickly.

# **What FreePlay Does**

FreePlay continuously captures competition video from three camera positions around each ring. The camera tablets send video to a central tournament server, which records and organizes the footage while keeping recent action immediately available. A ring-side laptop will provide the Instant Video Replay (IVR) interface, allowing an authorized official to review a disputed moment, move through the action, and compare synchronized camera angles.

# **Designed for Tournament Operations**

* **Multi-angle review:** Three views of each ring help officials see actions that may be obscured or ambiguous from a single position.  
* **Fast access to recent action:** Recent video is kept ready for replay instead of requiring an operator to search through long recordings.  
* **Scalable architecture:** The design targets as many as 14 rings and 42 simultaneous camera feeds.  
* **Local and self-contained:** FreePlay is designed to operate on the tournament's own wired network without depending on Internet or cloud connectivity.  
* **Efficient use of hardware:** Camera tablets perform video encoding, while the central server concentrates on receiving, recording, indexing, and delivering replay.  
* **Operational visibility:** System health, camera status, recording integrity, and network performance can be monitored centrally.

# **Uses FreeScore Hardware, Easy to Deploy and Manage**

The system is intentionally based on readily deployable and multi-purpose computing hardware rather than specialized broadcast infrastructure. The current design uses Samsung Android tablets as cameras, wired Ethernet at the rings, a central Mac mini-class server, and conventional laptops for IVR review. This approach is intended to make installation, replacement, expansion, and support more practical for tournament operators.

# **Built Around Reliability**

FreePlay records continuously rather than waiting for an official to request a replay. Video is compressed at the camera and sent over the tournament's controlled wired network. The server maintains both a short-term high-speed replay cache and durable recordings, allowing recent action to be accessed quickly while preserving the competition video for later review.

The project is also being developed with explicit validation of stream continuity, recording quality, camera synchronization, network recovery, long-duration operation, and full tournament load before the IVR client protocol is finalized.

# **Why FreePlay Is Different**

FreePlay is not intended to be a generic security-camera or streaming-video product adapted after the fact. Its architecture is being shaped around the workflow of martial arts competition: rings rather than rooms, three coordinated views rather than isolated cameras, event-centered replay rather than surveillance playback, and an IVR interface intended for fast officiating decisions.

# **Vision**

**The goal is a tournament-ready replay platform that gives officials rapid access to the right video, from the right angle, at the right moment—without requiring broadcast-scale infrastructure.**
