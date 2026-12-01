import type { ImageMetadata } from "astro";
import etnaTrail from "../assets/gallery/etna-trail.jpg";
import humanoidRobot from "../assets/gallery/humanoid-robot-tg2.jpg";
import liveGuitar from "../assets/gallery/live-guitar.png";

export interface GalleryItem {
  /** Put the file in src/assets/gallery/ and import it above. */
  image: ImageMetadata;
  /** Describes the photo for screen readers (what is in it, not what it means). */
  alt: string;
  /** Short heading shown under the photo. */
  title: string;
  /** Free text shown under the title. Leave empty for no description. */
  caption?: string;
  place?: string;
  /** Free-form, e.g. "2024" or "Summer 2023". */
  date?: string;
  /** CSS object-position for the thumbnail crop, e.g. "50% 30%". */
  position?: string;
}

// Shown in this order. Edit titles and captions freely.
export const gallery: GalleryItem[] = [
  {
    image: humanoidRobot,
    alt: "Gabriele working with a screwdriver on the open torso of a white humanoid robot in a lab",
    title: "Hands inside a humanoid",
    caption:
      "Fine-tuning a humanoid robot in the lab, as featured on Tg2 Weekend. Most of robotics happens at this distance: one cable, one screw, one joint at a time.",
    place: "Robotics lab"
  },
  {
    image: etnaTrail,
    alt: "Gabriele with a walking stick next to a trail sign on a foggy volcanic path, pointing towards Rifugio Sapienza",
    title: "Into the fog on Etna",
    caption: "Trail 704 towards Rifugio Sapienza. Zero visibility, black sand, and the best kind of silence.",
    place: "Mount Etna, Sicily"
  },
  {
    image: liveGuitar,
    alt: "Guitarist in sunglasses playing a black SG-style electric guitar on an outdoor stage in front of trees",
    title: "Live, outdoors",
    caption: "Playing an open-air gig on a summer afternoon. Music is the other side of the workbench.",
    place: "Open-air stage"
  }
];
