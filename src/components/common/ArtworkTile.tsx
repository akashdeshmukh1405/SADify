import { AlbumCover, type AlbumCoverProps } from '../songs/AlbumCover';

export function ArtworkTile(props: AlbumCoverProps) {
  return <AlbumCover {...props} />;
}
