import { setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import MapGL, { Layer, Marker, Source, type StyleSpecification } from 'react-map-gl/maplibre';
import { bounds, type LngLat } from '@/lib/geo';

setWorkerUrl(workerUrl);

const style: StyleSpecification = {
  version: 8,
  sources: { imagery: {
    type: 'raster', tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
  } },
  layers: [
    { id: 'ground', type: 'background', paint: { 'background-color': '#253c30' } },
    { id: 'imagery', type: 'raster', source: 'imagery' },
  ],
};

export default function ClubShotMap({ start, end }: { start: LngLat; end: LngLat }) {
  return (
    <MapGL mapStyle={style} initialViewState={{ bounds: bounds([start, end]), fitBoundsOptions: { padding: 45, maxZoom: 19 } }}
      style={{ height: 260 }} maxPitch={0} scrollZoom={false} dragRotate={false} touchPitch={false}>
      <Source type="geojson" data={{ type: 'LineString', coordinates: [start, end] }}>
        <Layer type="line" paint={{ 'line-color': '#facc15', 'line-width': 3 }} />
      </Source>
      <Marker longitude={start[0]} latitude={start[1]}><span className="rounded-full bg-white px-2 py-1 text-xs font-bold text-black">Start</span></Marker>
      <Marker longitude={end[0]} latitude={end[1]}><span className="rounded-full bg-yellow-300 px-2 py-1 text-xs font-bold text-black">Finish</span></Marker>
    </MapGL>
  );
}
