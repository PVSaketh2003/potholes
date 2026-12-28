// A video picked before signing in waits here until there is an account to add it to.
let waiting = []
export const hold = (files) => { waiting = files }
export const claim = () => waiting.splice(0)

export const VIDEOS = 'video/*,.mkv,.avi,.ts,.wmv,.m4v'
export function problemWith(file, maxMb) {
  if (!file.type.startsWith('video/') && !/\.(mkv|avi|ts|wmv|m4v)$/i.test(file.name)) return `${file.name} is not a video.`
  if (file.size > maxMb * 1048576) return `${file.name} is larger than ${maxMb} MB.`
}
