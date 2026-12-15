import Joi from 'joi';

/** A place on Earth, so that the route needs nobody's saved locations. */
const place = {
  lat: Joi.number().min(-90).max(90).required(),
  lon: Joi.number().min(-180).max(180).required(),
};

export const skyQuery = Joi.object({
  ...place,
  alt: Joi.number().min(-500).max(9000).default(0),
});

export const cloudQuery = Joi.object(place);
