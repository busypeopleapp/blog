---
title: "Our server attends every meeting and never pays attention"
description: "What an SFU is, how we built the one of BusyPeople in Go with Pion, and the journey of one packet from Alice's camera to Bob's screen."
date: 2026-12-22
mark: "never"
cover: sfu
coverLabels: ["Without a server", "With an SFU"]
coverCounts: ["Alice sends her video 4 times", "Alice sends her video once"]
coverCaption: "A call between five people. In yellow, what leaves Alice's computer. In blue, the copies the server makes for her."
tags: ["go", "webrtc", "pion"]
---

Every BusyPeople call goes through a server called an SFU. It receives everybody's video and sends it to everybody else. It never decodes an image, never resizes one, never analyses one. We all know a colleague who attends every meeting without following any. Ours at least has the decency to pass everything on.

This article explains what an SFU is, for a developer who has never touched WebRTC. Then it follows one packet from Alice's camera to Bob's screen, through the Go code that carries it. Snippets come from the repositories, most of them shortened.

## The multiplication problem

Browsers can call each other directly. With two people, it's perfect. With five, each one has to send their video four times, to four different people. That's 20 streams in total, and Alice's connection carries four of them upwards, the direction in which home connections are usually the least generous.

There are three classic answers:

| Name | Who does the work | For Alice, in a call of five |
| --- | --- | --- |
| Mesh | nobody, browsers talk to each other | sends 4 videos, receives 4 |
| MCU | the server decodes everything and makes a single video of it | sends 1, receives 1 |
| SFU | the server copies packets, without opening the images | sends 1, receives 4 |

The MCU is the comfortable option for browsers, and the expensive one for the server, which decodes and encodes video all day. It also raises a question of trust: to merge every video into one and mix the voices, it has to watch everything and listen to everything. That's its job.

The SFU, for *selective forwarding unit*, has the job of a postman. It receives, it delivers, and it doesn't need to read the mail to do so. A postman with a photocopier, admittedly, since everyone needs their own copy.

Ours lives in one Go package. On 22 December 2026, it was about 2,800 lines, comments included, without the tests and the generated code. That's little for a video server, because the hard part is done by [Pion](https://github.com/pion/webrtc), an implementation of WebRTC written in Go.

## Why our own?

There are very good SFUs ready to install. But ours isn't only a postman: it is a part of BusyPeople, and it speaks its language. [Its protocol](https://github.com/busypeopleapp/server/blob/next/internal/pkg/sfu/protocol.go) is our own, and it says things that only make sense here. When a call stops, for instance, the app has to know why, to tell people something better than "connection lost":

```go {file="internal/pkg/sfu/protocol.go"}
const (
	CloseCallEnded = 4410
	CloseCallFull  = 4413
	// ...
)

const (
	EndEnded   = "ended"
	EndExpired = "expired"
	EndQuota   = "quota"
)
```

Rules travel the same way. The number of people a workspace allows, or the time its plan leaves it, are written in the signed token that opens the door. The SFU applies them without asking anyone.

It also grows with the rest. To handle more calls, we add SFUs: each one introduces itself to the instance's server with its own key, receives its configuration, and gets its share of the calls.

Pion suits this well, because it is a library and not a finished server. It handles WebRTC, and has no opinion about our protocol.

## WebRTC in seven rows

WebRTC collects acronyms the way some people collect mugs: long after the cupboard is full. These will do:

| Word | What it is |
| --- | --- |
| SDP | a text where each side describes what it wants to send and receive |
| offer, answer | the two SDPs of a negotiation: one side proposes, the other replies |
| ICE candidate | an address where a side may be reached, such as `192.0.2.1:50000` |
| STUN, TURN | two servers that help with that: STUN tells you your public address, TURN relays when nothing else gets through |
| RTP | the packets that carry sound and images, numbered, over UDP |
| RTCP | the small messages about them: "I lost number 12", "send me a full image" |
| track | one source of media: a microphone, a camera, a screen |

WebRTC doesn't say how offers and answers travel. That's up to each application. For us, it's a WebSocket with JSON frames.

### For the nerds

You once sent an email by typing `HELO` in a `telnet` session on port 25, just for "fun"? Welcome, so did we. Here is your weekend:

- **The big picture:** [RFC 8825](https://www.rfc-editor.org/rfc/rfc8825.html) is the overview of WebRTC, and the map to all the others. Browsers follow [the W3C specification](https://www.w3.org/TR/webrtc/).
- **SDP:** [RFC 8866](https://www.rfc-editor.org/rfc/rfc8866.html), a format where every line starts with a letter and an equals sign, and where nobody will hear you scream.
- **Offers and answers:** [RFC 9429](https://www.rfc-editor.org/rfc/rfc9429.html), also known as JSEP. Yes, one more acronym.
- **ICE:** [RFC 8445](https://www.rfc-editor.org/rfc/rfc8445.html), or how to find a way between two computers that both hide behind a router.
- **STUN and TURN:** [RFC 8489](https://www.rfc-editor.org/rfc/rfc8489.html) and [RFC 8656](https://www.rfc-editor.org/rfc/rfc8656.html). We did warn you about the mugs.
- **RTP and RTCP:** [RFC 3550](https://www.rfc-editor.org/rfc/rfc3550.html), two for the price of one. The "I lost number 12" message is in [RFC 4585](https://www.rfc-editor.org/rfc/rfc4585.html).
- **Tracks:** [`MediaStreamTrack`](https://www.w3.org/TR/mediacapture-streams/#mediastreamtrack), at the W3C.

And for those who have plans this weekend: [MDN's documentation](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API), or [WebRTC for the Curious](https://webrtcforthecurious.com/), a free book that explains all of this in human language.

## Alice comes in

When Alice joins a call, our API gives her the address of an SFU and a signed token. The first frame on the WebSocket has to be `join`, with this token. The SFU checks the signature, and the token says which room she may enter.

Then come two WebRTC connections, not one:

```mermaid
sequenceDiagram
    participant A as Alice
    participant S as SFU
    participant B as Bob
    A->>S: join (token)
    S-->>A: joined
    A->>S: publish_offer
    S-->>A: publish_answer
    S->>B: subscribe_offer
    B-->>S: subscribe_answer
    A->>S: RTP packets
    S->>B: the same, or nearly
```

On the **publish** connection, the browser always makes the offer. On the **subscribe** connection, the SFU always does. With a single connection, both could make an offer at the same moment, and somebody would have to give way. WebRTC has a name for this collision, *glare*, and techniques to get out of it. We prefer one-way streets.

There is one precaution left. If three people turn on their camera while Bob's browser is still answering, the SFU doesn't send it three offers. It notes that something changed, and makes a single new offer after the reply:

```go {file="internal/pkg/sfu/participant.go"}
func (p *participant) negotiate() {
	if p.subOffering {
		p.subDirty = true
		return
	}
	offer, err := p.sub.CreateOffer(&webrtc.OfferOptions{ICERestart: p.subRestart})
	// ... SetLocalDescription, errors
	p.subOffering, p.subDirty, p.subRestart = true, false, false
	p.sess.send(OutFrame{Type: FrameSubscribeOffer, SDP: offer.SDP})
}
```

### When the firewall says no

Our SFU has a public address, so most browsers reach it directly. But some corporate networks only let ordinary web traffic out, and look at UDP the way a nightclub bouncer looks at trainers.

That's what TURN is for. If no direct path works, Alice's browser sends its packets to a TURN server, over TCP or TLS if it has to, and that server passes them on to the SFU:

```mermaid
flowchart LR
    A["Alice"] -.->|"UDP: blocked"| S["SFU"]
    A -->|"TLS"| T["TURN"]
    T -->|"UDP"| S
```

[Ours](https://github.com/busypeopleapp/server/blob/next/cmd/turn/README.md) is built on Pion too. When Alice joins, the API gives her its address and short-lived credentials, and her browser works out by itself whether it needs them. The packets stay encrypted between Alice and the SFU: the TURN server carries sealed envelopes. Yes, our postman has a postman.

The price is a detour, so a little more delay. It's still better than a call where Alice is only there in spirit.

## One room, one queue

In a room, everything happens at once. Frames arrive from the WebSockets, Pion calls us back when a track appears, timers expire. All of this touches the same state: who is here, who publishes what, who receives whom.

We could put a lock around each field, then spend our evenings looking for the one we forgot. Instead, each room has one goroutine that owns this state, and the others hand it functions to run:

```go {file="internal/pkg/sfu/room.go"}
// do queues work on the loop; false once the room is closed.
func (r *room) do(f func()) bool {
	r.mu.Lock()
	if r.stopped {
		r.mu.Unlock()
		return false
	}
	r.queue = append(r.queue, f)
	r.mu.Unlock()
	select {
	case r.wake <- struct{}{}:
	default:
	}
	return true
}
```

When Pion announces Alice's camera, the callback decides nothing itself. It takes a ticket, like everyone else:

```go {file="internal/pkg/sfu/participant.go"}
pub.OnTrack(func(t *webrtc.TrackRemote, recv *webrtc.RTPReceiver) {
	p.room.do(func() {
		if p.gen == gen && p.pub == pub {
			p.onTrack(t, recv)
		}
	})
})
```

The `if` matters. Between the ticket and its turn, Alice may have lost her connection and come back with another one. `gen` counts her sessions, and a track from a previous life is ignored.

Media packets don't queue there: they would wait behind the negotiations. They have their own path, and here it is.

## The journey of a packet

Each track received has its own goroutine, which reads and forwards until the connection closes:

```go {file="internal/pkg/sfu/forward.go"}
func (l *layer) read() {
	for {
		pkt, _, err := l.track.ReadRTP()
		if err != nil {
			return
		}
		ext, fresh := l.extend(pkt.SequenceNumber)
		// ... note that the track is alive, read the audio level
		pkt.Extension, pkt.Extensions, pkt.ExtensionProfile = false, nil, 0
		l.src.forward(l, pkt, ext, fresh)
	}
}
```

`forward` then goes through the subscribers and calls `write` for each one. If you were expecting a clever algorithm, it's a `for` loop, and we are very proud of it. That is the Go way: [*Clear is better than clever*](https://go-proverbs.github.io/), as the proverb says.

The header extensions are dropped on the way, because their numbers are negotiated separately on each connection: number 3 for Alice may mean something else entirely to Bob. The payload, meaning the image itself, goes through untouched.

So an SFU is a loop that copies packets? It would be, if everyone had the same screen and the same connection.

## Three Alices for the price of one and a bit

Bob shows Alice in the large tile. Chloé shows her in a thumbnail the size of a stamp. Sending both the same video would be a waste for one or a disappointment for the other, and the SFU can't resize, since it never decodes.

So Alice's device does it, before sending. It's called *simulcast*: her browser, or her desktop app, encodes her camera three times, in three sizes. The SFU encodes nothing: it receives the three versions and picks which one to pass on to each person.

```ts {file="web/packages/ui/src/lib/call-media.ts"}
const CAMERA_ENCODINGS: RTCRtpEncodingParameters[] = [
    { maxBitrate: 150_000, rid: 'q', scaleResolutionDownBy: 4 },
    { maxBitrate: 500_000, rid: 'h', scaleResolutionDownBy: 2 },
    { maxBitrate: 1_500_000, rid: 'f' },
];
```

Quarter, half and full: we call them layers. "Alice sends her video once" was therefore a slight simplification. But the two small ones cost less than half of the large one, and the total stays the same whether three or thirty people are watching. The web app then asks for `high` for the large tile, and `low` for the thumbnails:

```mermaid
flowchart LR
    A["Alice's camera"] -->|"f, full"| S["SFU"]
    A -->|"h, half"| S
    A -->|"q, quarter"| S
    S -->|"f"| B["Bob<br/>large tile"]
    S -->|"q"| C["Chloé<br/>thumbnail"]
```

That's the "selective" in "selective forwarding unit". It's also where the trouble starts.

### Changing horses

Chloé clicks on Alice's thumbnail, and has to go from `q` to `f`. The SFU can't just swap the packets, for two reasons.

**The image wouldn't make sense.** Most video images only describe what changed since a previous one. To start on a new layer, Chloé needs a *keyframe*, a complete image. So the SFU asks Alice's browser for one, and keeps sending the old layer in the meantime.

**The numbers wouldn't follow.** Each layer numbers its packets on its own. If Chloé goes from number 1,000 to number 48,213, her browser concludes that it has missed quite a lot. So the SFU rewrites the numbers, with an offset for each subscriber:

```go {file="internal/pkg/sfu/forward.go"}
func (d *downTrack) switchTo(l *layer, pkt *rtp.Packet, ext uint64) {
	d.cur, d.switchExt = l, ext
	if d.lastAt.IsZero() {
		return
	}
	elapsed := uint32(time.Since(d.lastAt).Seconds() * float64(d.clock))
	d.seqOff = d.lastSeq + 1 - pkt.SequenceNumber
	d.tsOff = d.lastTS + max(elapsed, 1) - pkt.Timestamp
}
```

Let's do it by hand. The last number sent to Chloé is 1,000, and the keyframe starts at 48,213:

| | Computation, on 16 bits | Result |
| --- | --- | --- |
| offset | 1,000 + 1 − 48,213 | 18,324 |
| first packet of the keyframe | 48,213 + 18,324 | 1,001 |
| next packet | 48,214 + 18,324 | 1,002 |

The subtraction goes below zero, the addition goes past 65,535, and the two cancel out. It's one of the rare moments in computing when integer overflow is on our side. The timestamps get the same treatment, and Chloé's browser sees a single, continuous video.

Here is where it all comes together, for each packet and each subscriber, without the locks:

```go {file="internal/pkg/sfu/forward.go"}
if l != d.cur {
	if l.rid != d.want {
		return // not the layer this subscriber wants
	}
	if !fresh || d.video && !isKeyframe(d.src.codec.MimeType, pkt.Payload) {
		l.keyframe() // asks for one, at most every 500 ms
		return
	}
	d.switchTo(l, pkt, ext)
} else if !fresh && ext < d.switchExt {
	return // from before the switch
}
out := &rtp.Packet{Header: pkt.Header, Payload: pkt.Payload, PaddingSize: pkt.PaddingSize}
out.SequenceNumber = pkt.SequenceNumber + d.seqOff
out.Timestamp = pkt.Timestamp + d.tsOff
```

`isKeyframe` reads the first few bytes of the payload. It's the only time the SFU glances at the video, and only to know whether a complete image starts there. No opinion will be formed about your bookshelf.

## The details that bite

UDP loses packets, delays them and shuffles them. Browsers, for their part, change their minds. Each of the points below has its test in the repository.

**A layer can go quiet without a word.** When Alice's connection weakens, her browser pauses the larger layers. It doesn't end the tracks, and it doesn't tell us. A subscriber on `f` would simply receive nothing, and stare at a frozen Alice. So a layer that has sent nothing for a second counts as paused, and the SFU moves its subscribers to the nearest one that sends. They only go back once the layer has been sending again for two seconds. Otherwise, a hesitant connection would send everyone up and down, like a lift with a child at the buttons.

**Asking again, but not forever.** When a packet is missing, the SFU asks the browser for it again, with a message called a NACK. By default, Pion asks every 100 ms until the packet arrives, or until newer ones push it out of its log. On a paused layer, no newer packet comes. The SFU would keep asking for the same packets, and a browser already short of bandwidth would spend it sending them again. We stop at four:

```go {file="internal/pkg/sfu/media.go"}
webrtc.RegisterDefaultInterceptorsWithOptions(m, registry, webrtc.WithNackGeneratorOptions(
	nack.GeneratorMaxNacksPerPacket(maxNacksPerPacket), // 4
))
```

**The packet that came back was turned away.** WebRTC encrypts its packets, and refuses those that are too old, so that nobody can replay them. In Pion, "too old" means 64 packets behind by default. But a keyframe in 720p is dozens of packets on its own. The SFU could ask for a lost packet, receive it, and throw it away for being late. Then ask for it again, naturally. Our window is 1,024 packets:

```go {file="internal/pkg/sfu/media.go"}
s.SetSRTPReplayProtectionWindow(srtpReplayWindow) // 1024
```

**A keyframe can be a ghost.** A retransmitted packet can be the start of an old keyframe, whose other packets went by long ago. Switching on it would give Chloé the beginning of an image, and never the end. That's the role of `fresh` in the code above: we only switch on a packet newer than all those before it.

## What Pion does, and what we do

| Pion | Us |
| --- | --- |
| applying offers, writing answers | who makes the offer, and when |
| ICE, encryption, UDP | which ports it may use |
| reading and writing RTP and RTCP | who receives what, and with which numbers |
| asking for lost packets | when to stop asking |
| | rooms, tokens, reconnections, layers |

In short, Pion takes care of the protocols, and we take care of the people. A device that loses its WebSocket, for instance, keeps its place for ten seconds: the others see a frozen image, and the call goes on when it comes back. Ten seconds is also about what it takes to find out which cable the cat pulled.

## What it doesn't guarantee

**Calls aren't end-to-end encrypted.** Media is encrypted between each browser and the SFU, not from one end to the other. So the SFU *could* see what goes through it, private chats included. It doesn't: it forwards packets, without decoding the sound or the images, without analysing them and without storing them. All it reads is what forwarding needs: the headers, the sound level the browser writes in them, and the first few bytes that announce a full image. You don't have to take our word for it, since [the code is public](https://github.com/busypeopleapp/server/tree/next/internal/pkg/sfu). But it is a property of that code, not of the encryption: a modified server could do otherwise.

**It doesn't measure Bob's connection.** The SFU avoids the layers Alice no longer sends. If Bob's connection can't keep up, though, it doesn't go down a layer by itself: it sends the one his app asked for.

**It copies, so it sends a lot.** In a call of `n` people, up to `n × (n − 1)` videos come out of it. The browsers no longer do the multiplication, but somebody still has to.

**A call lives on one SFU.** If that server stops, its calls stop with it. How we choose one, and what happens when it goes down, will be the subject of another article.

## Try it

It's all in [busypeopleapp/server](https://github.com/busypeopleapp/server). The tests run the SFU against real Pion clients, which publish, lose packets and pause layers. With Go installed:

```sh
git clone https://github.com/busypeopleapp/server.git && cd server
make prepare   # dependencies, generated code, git hooks
go test ./internal/pkg/sfu -v -run 'PausedLayer|LateRetransmission'
```

Or read the code, in the order of the packet:

- [`media.go`](https://github.com/busypeopleapp/server/blob/next/internal/pkg/sfu/media.go) sets up Pion: codecs, lost packets, ports;
- [`participant.go`](https://github.com/busypeopleapp/server/blob/next/internal/pkg/sfu/participant.go) negotiates the two connections of each device;
- [`forward.go`](https://github.com/busypeopleapp/server/blob/next/internal/pkg/sfu/forward.go) copies the packets and changes layers;
- [the protocol](https://github.com/busypeopleapp/server/blob/next/cmd/sfu/README.md) is documented frame by frame, if you'd like to write a client.

Then join a call and turn your camera on. The server won't notice that you tidied up.
