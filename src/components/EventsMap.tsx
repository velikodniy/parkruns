import { Text } from "@mantine/core";
import { useEffect, useMemo } from "react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Run } from "../types.ts";
import { buildVisitedEvents, type VisitedEvent } from "../map-data.ts";

const defaultIcon = new L.Icon({
  iconRetinaUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});
L.Marker.prototype.options.icon = defaultIcon;

interface EventsMapProps {
  runs: Run[];
  height?: number;
}

function FitBounds({ events }: { events: VisitedEvent[] }) {
  const map = useMap();

  useEffect(() => {
    if (events.length === 0) return;

    const bounds = L.latLngBounds(events.map((e) => e.coordinates));
    map.fitBounds(bounds, { padding: [30, 30] });
  }, [events, map]);

  return null;
}

export function EventsMap({ runs, height = 400 }: EventsMapProps) {
  const events = useMemo(() => buildVisitedEvents(runs), [runs]);

  if (events.length === 0) {
    return <Text c="dimmed">No locations available for these events.</Text>;
  }

  return (
    <MapContainer
      center={events[0].coordinates}
      zoom={10}
      scrollWheelZoom
      style={{ height, width: "100%", borderRadius: 8 }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds events={events} />
      {events.map((event) => (
        <Marker key={event.id} position={event.coordinates}>
          <Popup>
            <strong>{event.name}</strong>
            <br />
            Visits: {event.visitCount}
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}
