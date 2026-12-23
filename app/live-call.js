// The bar's side of two-way voice: one WebRTC call to the voice service.
// The main process only passes the offer and the answer along, so sound
// never goes through it. Events from the call go to the main process only
// when Opensky reads them; it decides what goes back on the call.
const liveEvents = [
  "delegation.created",
  "session.usage.updated",
  "input_transcript.added",
  "error",
  "session.closed",
];
class LiveCall {
  constructor(track, { offer, event, ended, Peer, play }) {
    this.offer = offer; // sdp => Promise<answer sdp | null>
    this.event = event; // message => void
    this.ended = ended; // why => void
    this.Peer = Peer || globalThis.RTCPeerConnection;
    this.play = play; // MediaStream => stop function
    // Its own copy, so Mute and hang-up never touch the regular microphone.
    this.track = track.clone();
    this.closed = false;
  }
  async start() {
    const peer = (this.peer = new this.Peer());
    this.channel = peer.createDataChannel("oai-events");
    this.channel.onmessage = ({ data }) => {
      if (this.closed || typeof data !== "string" || data.length > 65536)
        return;
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      if (msg && liveEvents.includes(msg.type)) this.event(msg);
    };
    peer.ontrack = ({ streams }) => {
      if (!this.closed && streams?.[0])
        this.stopPlaying = this.play(streams[0]);
    };
    peer.onconnectionstatechange = () => {
      if (["failed", "closed"].includes(peer.connectionState)) this.end();
    };
    peer.addTrack(this.track, new MediaStream([this.track]));
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    if (this.closed) return false;
    const answer = await this.offer(peer.localDescription?.sdp || offer.sdp);
    if (this.closed || typeof answer !== "string") {
      this.close();
      return false;
    }
    await peer.setRemoteDescription({ type: "answer", sdp: answer });
    return !this.closed;
  }
  // Only messages the main process chose. The bar adds nothing.
  send(msg) {
    if (this.closed || this.channel?.readyState !== "open") return;
    this.channel.send(JSON.stringify(msg));
  }
  mute(on) {
    this.track.enabled = !on;
  }
  // The call dropped on its own.
  end() {
    if (this.closed) return;
    this.close();
    this.ended("connection");
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.channel?.close();
    } catch {}
    try {
      this.peer?.close();
    } catch {}
    this.track.stop();
    this.stopPlaying?.();
  }
}
if (typeof module !== "undefined") module.exports = { LiveCall, liveEvents };
